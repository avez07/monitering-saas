# Billing API

Base path `/api`. Session cookie + CSRF like every dashboard route. Owner = changes; admin = read-only; viewer = no access (except `GET /api/storage`, open to every member).
Money is always integer minor units (USD cents, INR paise). Plan state changes only through verified provider webhooks (or `BILLING_DEV_MODE`), never from client input.

## GET /api/billing  (owner, admin)

```json
{
  "plans": [ { "id": "starter", "name": "Starter", "priceUsdCents": 900, "priceInrPaise": 59900,
               "includedServers": 3, "monitors": 25, "members": 3, "alertRules": 20, "retentionDays": 30, "storageGb": 10, "...": "other plan fields" } ],
  "subscription": { "planId": "pro", "status": "active|past_due|cancelled|trialing", "interval": "monthly|annual",
                    "periodEnd": "ISO", "cancelAtPeriodEnd": false, "provider": "stripe|razorpay|null",
                    "currency": "USD|INR|null", "pastDueSince": "ISO|null" },
  "invoices": [ { "number": "...", "amount": 70800, "subtotal": 59900, "tax": 10782, "taxRate": 0.18,
                  "currency": "INR", "status": "paid|failed|simulated", "provider": "razorpay",
                  "periodStart": "ISO", "periodEnd": "ISO", "url": "hosted invoice url or null", "createdAt": "ISO" } ],
  "provider": "mock",
  "providers": { "razorpay": { "configured": true, "currency": "INR" }, "stripe": { "configured": false, "currency": "USD" } },
  "devMode": false,
  "gst": { "rate": 0.18 },
  "graceDays": 7,
  "profile": { "legalName": "", "email": "", "country": "IN", "state": "", "gstin": "", "address": "" },
  "canManage": true
}
```
`providers.*.configured=false` means checkout returns 503; show "Payments are not available yet". INR total for a plan = `priceInrPaise`, plus 18 % GST only when `GST_ENABLED=true` (set it once the company is GST registered; `gst.rate` is 0 until then). Annual price = 10 x monthly.
`plans[].storageGb` is the monthly storage included in the plan (see Storage below).

## Storage (monthly limit and add-on packs)
"Storage" is the volume of OTLP data (traces, logs including container logs, app metrics) accepted per calendar month (UTC), counted as uncompressed request bytes. 1 GB = 1024^3 bytes. See `docs/api/apps.md` section 1 for what ingest does at the limit.

**Monthly limit** = the plan's `storageGb` + `packs` x 50 GB. Packs count only on paid plans (`priceUsdCents > 0`).

| Plan | Free | Starter | Pro | Business |
|---|---|---|---|---|
| `storageGb` | 1 | 10 | 50 | 250 |

- `storageGb` is a `SubscriptionPlan` column (default 1). `PLAN_QUOTA_BYTES` in `services/otel-usage.js` is only the fallback when a plan has no value. `setQuotaOverride` (tests, emergency tuning) replaces the enforced limit for every plan.
- A pack is `{ "gb": 50, "inrPaise": 49900, "usdCents": 600 }` per month, at most 20 per organization (`Organization.storagePacks`). Nothing charges for packs yet: no provider call and no invoice.
- A change to the pack count drops the cached limit, so it applies to the next telemetry request.
- Moving to Free sets `storagePacks` to 0: immediate downgrade, dev change, provider cancellation, dunning and a staff plan change. A downgrade scheduled for period end keeps the packs until the subscription actually becomes Free. A switch between paid plans keeps them. A cancelled subscription that has passed its period end also loses them when it is given a plan again. Quota warning emails (80%, 100%) are sent again after the limit changes. The removal has no audit entry of its own.

### GET /api/storage  (any member)

```json
{
  "plan": { "id": "starter", "name": "Starter", "paid": true },
  "month": "2026-12",
  "resetsAt": "2027-01-01T00:00:00.000Z",
  "usedBytes": 4294967296,
  "bySignal": { "traces": 1073741824, "logs": 3221225472, "metrics": 0 },
  "includedBytes": 10737418240,
  "limitBytes": 64424509440,
  "percent": 6.7,
  "packs": 1,
  "maxPacks": 20,
  "pack": { "gb": 50, "inrPaise": 49900, "usdCents": 600 },
  "dailyAverageBytes": 780903145,
  "projectedBytes": 24207997487,
  "projectedPercent": 37.6,
  "runsOutAt": null,
  "suggestedPacks": 1,
  "canManage": true,
  "canBuy": false
}
```

- `includedBytes` is the plan alone; `limitBytes` includes packs. `packs` is 0 on an unpaid plan. `percent` and `projectedPercent` are against `limitBytes`, one decimal, and can exceed 100.
- Estimate: `dailyAverageBytes` = `usedBytes` / days since the 1st 00:00 UTC (at least 1). `projectedBytes` = that average x days in the month, never below `usedBytes`.
- `runsOutAt` (ISO or null): when `limitBytes` is reached at the average rate, if before month end; the current time if already reached.
- `suggestedPacks`: the **total** packs (not additional to `packs`) needed to cover `projectedBytes` above `includedBytes`, 0 to 20. It is also computed on Free, where packs cannot be added.
- `canManage` = caller is the owner. `canBuy` = `BILLING_DEV_MODE` (packs can be added self-serve); it does not depend on role or plan.
- Errors: `402` / `403` no valid subscription.

### PUT /api/billing/storage  (owner)
Body (strict) `{ "packs": 0..20 }`: the new total, not an increment. Returns the same shape as `GET /api/storage`.

- Self-serve adding works only with `BILLING_DEV_MODE=true`. Otherwise a value above the current count is `503 {error:"Extra storage can't be bought online yet. Contact support to add it."}`. Lowering or keeping the count is always allowed. Staff can grant packs (below).
- Errors: `400` invalid body; `400 {error:"Upgrade to a paid plan to add storage."}` for `packs > 0` on an unpaid plan (outside dev mode, an increase gets the 503 first); `403` not the owner; `402` / `403` no valid subscription (adding checks this before saving; the report in the response needs it too).
- Audit (organization log): `billing.storage_changed`, target `"<n> storage packs"`, details `{ from, to }`.

### POST /api/platform/orgs/:id/storage  (platform admin)
Body (strict) `{ "packs": 0..20, "note": "optional, max 500" }`. Grants or removes packs with no charge, in any billing mode. `200 { "packs": 3, "message": "Extra storage set to 3 packs." }`.

- Errors: `400` invalid body, or `packs > 0` on an unpaid plan; `403` not a platform admin; `404` organization not found; `402` / `403` adding packs to an organization with no valid subscription (removing always works).
- Audit (platform log): `org.storage_changed`, details `{ from, to, note? }`.
- `GET /api/platform/orgs/:id`: `organization.storagePacks` is the stored count and `usage.telemetry.quotaBytes` includes packs.

## PUT /api/billing/profile  (owner)
Body (all optional strings): `legalName, email, country (ISO-2), state (2-digit GST state code, India), gstin, address`. GSTIN is validated (15 chars) and optional. Returns the saved profile. `GET /api/billing/profile` (owner, admin) returns it.

## POST /api/billing/checkout  (owner)
Body `{ "planId": "pro", "interval": "monthly|annual" (default monthly), "currency": "USD|INR" }`.
- Paid plan, nothing active -> `{ "url": "https://..." }` (Stripe Checkout / Razorpay subscription page). Redirect the browser there. Return pages are `APP_URL/settings/billing?checkout=success|cancelled`.
- Paid plan while a paid subscription exists (same provider/currency) -> plan is changed through the provider: `{ "pending": true, "message": "..." }`; the new plan appears after the provider webhook (refresh in a few seconds).
- `planId: "free"` -> downgrade: with a paid subscription it is cancelled at period end `{ "scheduled": true, "effectiveAt": "ISO" }`; without one the switch is immediate `{ "switched": true }`.
- Errors: `503 {error:"Payments are not configured yet."}`; `400` plain-language over-limit message (below); `409` different provider/currency already active (cancel first); `404` unknown plan.

Downgrade over limit (400, `reason: "plan_limits_exceeded"`): `Your Starter plan allows 3 servers, but you have 5. Remove 2 servers, 1 website check before switching.`

## POST /api/billing/portal  (owner)
Stripe customer portal (card, invoices, cancel) -> `{ "url" }`. `400` if the account is not on Stripe (Razorpay has no portal; use cancel), `503` if unconfigured.

## POST /api/billing/cancel  (owner)
Cancel at period end. Returns the subscription row (`cancelAtPeriodEnd: true`). Access continues until `periodEnd`, then the account moves to Free automatically.

## POST /api/billing/change  (owner, dev only)
`{planId, interval}`; works only when `BILLING_DEV_MODE=true` (otherwise 403). Switches plan with no payment. Never enabled in production.

## Dunning
Failed payment -> subscription `past_due`, `pastDueSince` set, owner emailed. After 7 days with no successful payment the account is moved to Free (existing data kept; new additions blocked above Free limits). A later successful payment on the same subscription restores `active`.

## Webhooks (not for the frontend)
`POST /api/webhooks/stripe`, `POST /api/webhooks/razorpay` - raw body, signature verified, idempotent per (provider, event id).
