# Billing setup (Razorpay, rupees only)

Code is complete; it activates when you add keys. Without keys, checkout returns `503 Payments are not configured yet.`

## Environment variables
| Variable | Purpose |
|---|---|
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay API keys (Settings > API Keys). Use `rzp_live_` keys in production. |
| `RAZORPAY_WEBHOOK_SECRET` | secret you type when creating the Razorpay webhook |
| `COMPANY_GSTIN`, `COMPANY_STATE`, `GST_ENABLED` | your GSTIN, 2-digit state code and the GST switch |
| `BILLING_DEV_MODE` | `true` only on a dev machine: `/api/billing/change` switches plans without payment and `PUT /api/billing/storage` can add storage packs. The server refuses to start in production with it on. |

## How payment works
Plans are prepaid: the owner pays one Razorpay order for 30 or 365 days, and nothing renews by itself.
Paying again before the end adds to the paid time. Owners get an email 7 days and 1 day before the end.

## Razorpay
1. Create a Razorpay account (Test mode first); complete KYC for live.
2. Settings > Webhooks: URL `https://<API_PUBLIC_URL>/api/webhooks/razorpay`, secret = `RAZORPAY_WEBHOOK_SECRET`, event `order.paid`.
3. Test mode: use Razorpay test cards/UPI (`success@razorpay`); webhooks need a public tunnel to your API.
4. Enter your GSTIN in `COMPANY_GSTIN`. Customers may add theirs in Plan & billing; invoices show CGST/SGST (same state) or IGST.

## Notes
- Plan changes happen only after a verified payment; replays are ignored (table `WebhookEvent`).
- When a paid period ends the account moves to Free: extra servers and website checks are paused, and Slack, Discord and webhook alerts stop.
- Extra-server billing is not implemented; plans are flat prices.
