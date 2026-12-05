import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { estimate, setStoragePacks } from '../src/services/storage.js';
import { checkQuota, addUsage, storageLimitBytes } from '../src/services/otel-usage.js';
import { orgPlanCached } from '../src/services/limits.js';
import { billingProvider, planChanged } from '../src/services/billing.js';
import { changePlan, changeStorage } from '../src/services/platform.js';
import { setup, closeStore, register } from './helpers.js';
import { setPlan } from './agent-helpers.js';

const GB = 1024 ** 3;
let store, app;
const devMode = config.BILLING_DEV_MODE;
beforeEach(async () => {
  ({ store, app } = await setup());
  config.BILLING_DEV_MODE = true;
});
after(async () => {
  config.BILLING_DEV_MODE = devMode;
  await closeStore();
});

const report = async (owner) => {
  const r = await owner.client.get('/api/storage');
  assert.equal(r.status, 200, r.text);
  return r.body;
};
const buy = (owner, packs) => owner.client.put('/api/billing/storage').send({ packs });

test('the limit is the plan storage plus packs, and packs count only on paid plans', () => {
  assert.equal(storageLimitBytes({ id: 'pro', storageGb: 50, priceUsdCents: 2900 }, 2), 150 * GB);
  assert.equal(storageLimitBytes({ id: 'free', storageGb: 1, priceUsdCents: 0 }, 2), GB);
});

test('the estimate projects the month from the daily average', () => {
  const now = Date.UTC(2026, 11, 11); // ten full days into a 31 day month
  const e = estimate({ usedBytes: 20 * GB, limitBytes: 50 * GB, includedBytes: 10 * GB, now });
  assert.equal(e.dailyAverageBytes, 2 * GB);
  assert.equal(e.projectedBytes, 62 * GB);
  assert.equal(e.runsOutAt, new Date(Date.UTC(2026, 11, 26)).toISOString());
  assert.equal(e.suggestedPacks, 2);
  const calm = estimate({ usedBytes: GB, limitBytes: 50 * GB, includedBytes: 50 * GB, now });
  assert.equal(calm.runsOutAt, null);
  assert.equal(calm.suggestedPacks, 0);
});

test('the owner buys packs in development mode and the new limit is enforced at once', async () => {
  const owner = await register(app, 'Store');
  await setPlan(store, owner, 'starter');
  assert.equal((await report(owner)).limitBytes, 10 * GB);
  const { storageBytes } = await orgPlanCached(store, owner.orgId);
  await addUsage(store, owner.orgId, 'starter', 11 * GB, 'logs', storageBytes);
  assert.equal((await checkQuota(owner.orgId, 'starter', storageBytes)).over, true);

  const bought = await buy(owner, 1);
  assert.equal(bought.status, 200, bought.text);
  assert.equal(bought.body.limitBytes, 60 * GB);
  const next = await orgPlanCached(store, owner.orgId);
  assert.equal(next.storageBytes, 60 * GB);
  assert.equal((await checkQuota(owner.orgId, 'starter', next.storageBytes)).over, false);
  assert.equal((await owner.client.get('/api/apps/settings')).body.usage.limitBytes, 60 * GB);
});

test('free plans cannot add storage, and moving to free removes it', async () => {
  const owner = await register(app, 'Freebie');
  await setPlan(store, owner, 'free');
  assert.equal((await buy(owner, 1)).status, 400);
  await setPlan(store, owner, 'pro');
  assert.equal((await buy(owner, 2)).status, 200);
  await setPlan(store, owner, 'free');
  await planChanged(store, owner.orgId);
  assert.equal((await store.find('organization', { id: owner.orgId })).storagePacks, 0);
});

test('without online payments packs can be removed but not added', async () => {
  const owner = await register(app, 'Live');
  await setPlan(store, owner, 'pro');
  assert.equal((await buy(owner, 2)).status, 200);
  config.BILLING_DEV_MODE = false;
  assert.equal((await buy(owner, 3)).status, 503);
  assert.equal((await buy(owner, 1)).status, 200);
  assert.equal((await report(owner)).packs, 1);
});

test('only the owner changes storage; other roles can still see it', async () => {
  const owner = await register(app, 'Roles');
  await setPlan(store, owner, 'pro');
  const member = await store.find('organizationMember', { orgId: owner.orgId });
  await store.update('organizationMember', member.id, { role: 'admin' });
  assert.equal((await buy(owner, 1)).status, 403);
  assert.equal((await report(owner)).canManage, false);
});

test('a platform admin can grant storage, which is audited, and a change to free removes it', async () => {
  const owner = await register(app, 'Granted');
  await setPlan(store, owner, 'business');
  const staff = await register(app, 'Staff');
  const admin = await store.find('user', { email: staff.email });
  assert.ok(admin);
  await changeStorage(store, admin, owner.orgId, { packs: 3, note: 'pilot' });
  assert.equal((await report(owner)).limitBytes, 400 * GB);
  const rows = await store.list('platformAuditLog', { targetId: owner.orgId, action: 'org.storage_changed' });
  assert.equal(rows.length, 1);
  await changePlan(store, admin, owner.orgId, { planId: 'free' });
  assert.equal((await store.find('organization', { id: owner.orgId })).storagePacks, 0);
});

test('after the subscription lapses, packs can still be removed and do not return with a new plan', async () => {
  const owner = await register(app, 'Lapsed');
  await setPlan(store, owner, 'pro');
  assert.equal((await buy(owner, 3)).status, 200);
  const row = await store.find('subscription', { orgId: owner.orgId });
  await store.update('subscription', row.id, { cancelAtPeriodEnd: true, periodEnd: new Date(Date.now() - 60000) });
  await setStoragePacks(store, owner.orgId, 2);
  assert.equal((await store.find('organization', { id: owner.orgId })).storagePacks, 2);
  await billingProvider.changeSubscription(store, owner.orgId, await store.find('subscriptionPlan', { id: 'pro' }), 'monthly');
  assert.equal((await store.find('organization', { id: owner.orgId })).storagePacks, 0);
});
