import { assert } from '../lib/errors.js';
import { entitlements, forgetOrgFeatures } from './limits.js';
import {
  MAX_STORAGE_PACKS,
  STORAGE_PACK,
  monthEnd,
  quotaBytes,
  readUsage,
  storageLimitBytes,
} from './otel-usage.js';

const GB = 1024 ** 3;
const DAY = 86400000;

/** Where the month is heading at the average rate so far. Less than one day of data counts as a full day. */
export function estimate({ usedBytes, limitBytes, includedBytes, now = Date.now() }) {
  const date = new Date(now);
  const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const end = monthEnd(now).getTime();
  const dailyAverageBytes = usedBytes / Math.max(1, (now - start) / DAY);
  const projectedBytes = Math.round(Math.max(usedBytes, dailyAverageBytes * ((end - start) / DAY)));
  let runsOutAt = null;
  if (usedBytes >= limitBytes) runsOutAt = new Date(now).toISOString();
  else if (dailyAverageBytes > 0) {
    const at = now + ((limitBytes - usedBytes) / dailyAverageBytes) * DAY;
    if (at < end) runsOutAt = new Date(at).toISOString();
  }
  const missing = Math.max(0, projectedBytes - includedBytes);
  return {
    dailyAverageBytes: Math.round(dailyAverageBytes),
    projectedBytes,
    projectedPercent: Math.round((projectedBytes / limitBytes) * 1000) / 10,
    runsOutAt,
    suggestedPacks: Math.min(MAX_STORAGE_PACKS, Math.ceil(missing / (STORAGE_PACK.gb * GB))),
  };
}

/** Everything the Storage settings page shows. */
export async function storageReport(store, orgId, now = Date.now()) {
  const { plan } = await entitlements(store, orgId);
  const org = await store.find('organization', { id: orgId });
  const usage = await readUsage(orgId, now);
  const paid = plan.priceInrPaise > 0;
  const packs = paid ? (org?.storagePacks ?? 0) : 0;
  const includedBytes = storageLimitBytes(plan, 0);
  const limitBytes = quotaBytes(plan.id, storageLimitBytes(plan, packs));
  return {
    plan: { id: plan.id, name: plan.name, paid },
    month: usage.month,
    resetsAt: usage.resetsAt,
    usedBytes: usage.bytes,
    bySignal: usage.bySignal,
    includedBytes,
    limitBytes,
    percent: Math.round((usage.bytes / limitBytes) * 1000) / 10,
    packs,
    maxPacks: MAX_STORAGE_PACKS,
    pack: STORAGE_PACK,
    ...estimate({ usedBytes: usage.bytes, limitBytes, includedBytes, now }),
  };
}

/** Set the number of extra storage packs. The new limit applies to the next telemetry request. */
export async function setStoragePacks(store, orgId, packs) {
  const before = (await store.find('organization', { id: orgId }))?.storagePacks ?? 0;
  // Removing packs never depends on the subscription: it also works when the subscription has expired.
  if (packs > before) {
    const { plan } = await entitlements(store, orgId);
    assert(plan.priceInrPaise > 0, 400, 'Upgrade to a paid plan to add storage.');
  }
  await store.update('organization', orgId, { storagePacks: packs });
  await forgetOrgFeatures(orgId);
  return { before, packs };
}

/** Add-ons end with a cancelled subscription: call before a lapsed one is given a plan again. */
export async function dropLapsedStorage(store, subscription) {
  if (subscription?.cancelAtPeriodEnd && new Date(subscription.periodEnd) < new Date())
    await store.update('organization', subscription.orgId, { storagePacks: 0 });
}

/** Add-ons (storage packs, extra servers) end when an organization moves to the Free plan. */
export async function resetStorageIfFree(store, orgId) {
  const subscription = await store.find('subscription', { orgId });
  if (subscription?.planId !== 'free') return;
  const org = await store.find('organization', { id: orgId });
  if (org?.storagePacks || org?.extraServers)
    await store.update('organization', orgId, { storagePacks: 0, extraServers: 0 });
}
