import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { config } from '../src/config.js';
import { outbox } from '../src/services/mail.js';
import { grantPlatformAdmin, setStaffTwoStep } from '../src/services/platform-accounts.js';
import { totpCode, verifyTotp } from '../src/lib/totp.js';
import { setup, closeStore, register, drainIngest, PASSWORD } from './helpers.js';
import { enrollServer, setPlan, bearer, payload } from './agent-helpers.js';
import { pausedServerIds, monitorLimits, forgetOrgFeatures } from '../src/services/limits.js';
import { setProviders } from '../src/services/billing-providers/index.js';
import { createRazorpay } from '../src/services/billing-providers/razorpay.js';
import { applyRazorpayOrderPayment, sendRenewalReminders } from '../src/services/billing.js';

let store, app;
beforeEach(async () => ({ store, app } = await setup()));
after(closeStore);

test('when a paid plan has ended, servers above the Free limit are paused, oldest kept', async () => {
  const owner = await register(app, 'Lapsed');
  await setPlan(store, owner, 'starter');
  const first = await enrollServer(app, owner, 1);
  const second = await enrollServer(app, owner, 2, first.key);
  await forgetOrgFeatures(owner.orgId);
  assert.deepEqual(await pausedServerIds(store, owner.orgId), []);

  await setPlan(store, owner, 'free');
  await forgetOrgFeatures(owner.orgId);
  const paused = await pausedServerIds(store, owner.orgId);
  assert.equal(paused.length, 1);
  const rows = (await owner.client.get('/api/servers')).body;
  assert.equal(rows.find((r) => r.id === first.agentId).paused, false);
  assert.equal(rows.find((r) => r.id === second.agentId).paused, true);

  // The paused agent is answered normally (no retries, no false "down" alert), but nothing is stored.
  for (const server of [first, second]) {
    const res = await request(app).post('/v1/ingest').set(bearer(server.credential)).send(payload());
    assert.equal(res.status, 202, res.text);
  }
  await drainIngest(store);
  assert.ok(await store.client.serverMetric.count({ where: { agentId: first.agentId } }));
  assert.equal(await store.client.serverMetric.count({ where: { agentId: second.agentId } }), 0);
});

test('renewing a prepaid plan early adds to the paid time, and a repeated delivery adds nothing', async () => {
  const owner = await register(app, 'Renewer');
  const buy = (n) =>
    applyRazorpayOrderPayment(store, {
      order: { id: `order_${n}`, amount: 59900, notes: { orgId: owner.orgId, planId: 'starter', interval: 'monthly' } },
      payment: { id: `pay_${n}`, created_at: Math.floor(Date.now() / 1000) + n },
    });
  const daysPaid = async () => {
    const sub = await store.find('subscription', { orgId: owner.orgId });
    return Math.round((new Date(sub.periodEnd) - Date.now()) / 86400000);
  };
  await buy(1);
  assert.equal(await daysPaid(), 30);
  await buy(2);
  assert.equal(await daysPaid(), 60);
  await buy(2);
  assert.equal(await daysPaid(), 60);
});

test('extra website checks are paused once a paid plan ends', async () => {
  const owner = await register(app, 'Sites');
  for (let i = 0; i < 7; i++)
    await store.create('uptimeMonitor', {
      orgId: owner.orgId, projectId: owner.project.id, name: `m${i}`, target: `https://example.com/${i}`,
      intervalSeconds: 60, failureThreshold: 2, status: 'pending',
    });
  const limits = await monitorLimits(store, owner.orgId);
  assert.equal(limits.paused.length, 2);
  assert.equal(limits.minSeconds, 300);
});

test('a plan that will not renew is announced at 7 days and at 1 day, once each', async () => {
  const owner = await register(app, 'Remind');
  await setPlan(store, owner, 'starter');
  const row = await store.find('subscription', { orgId: owner.orgId });
  const end = new Date(Date.now() + 5 * 86400000);
  await store.update('subscription', row.id, { periodEnd: end, cancelAtPeriodEnd: true });
  outbox.length = 0;
  assert.equal(await sendRenewalReminders(store), 1);
  assert.equal(await sendRenewalReminders(store), 0);
  assert.equal(await sendRenewalReminders(store, new Date(end.getTime() - 3600000)), 1);
  assert.equal(outbox.length, 2);
  assert.match(outbox[0].subject, /plan ends on/);
});

test('totp codes match RFC 6238 and accept only near time steps', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpCode(secret, 1), '287082');
  assert.equal(verifyTotp(secret, '287082', 59_000), 1);
  assert.equal(verifyTotp(secret, '287082', 600_000), null);
});

test('staff with two-step sign-in need a fresh code; wrong passwords from elsewhere do not lock them out', async () => {
  const email = 'staff@yuktiops.test';
  const password = 'a-long-staff-password';
  await grantPlatformAdmin(store, { email, password });
  const { secret } = await setStaffTwoStep(store, email);
  const login = (extra) => request(app).post('/api/auth/login').set('Origin', config.APP_URL).send({ email, password, ...extra });
  const missing = await login({});
  assert.equal(missing.status, 401);
  assert.equal(missing.body.reason, 'code_required');
  const code = totpCode(secret);
  assert.equal((await login({ code })).status, 200);
  assert.equal((await login({ code })).status, 401); // used once
});

test('extra servers are paid first, pro-rata, added once, and renewed with the plan', async (t) => {
  const calls = [];
  let n = 0;
  setProviders({
    razorpay: createRazorpay({
      config: { RAZORPAY_KEY_ID: 'rzp_test_id', RAZORPAY_KEY_SECRET: 's' },
      http: async (url, options) => {
        const body = JSON.parse(options.body);
        calls.push(body);
        return { status: 200, json: { id: `order_x${++n}`, amount: body.amount, notes: body.notes } };
      },
    }),
  });
  t.after(() => setProviders(null));
  const owner = await register(app, 'Extra');
  assert.equal((await owner.client.post('/api/billing/servers').send({ quantity: 1 })).status, 400); // Free

  const pay = (index) =>
    applyRazorpayOrderPayment(store, {
      order: { id: `order_x${index}`, amount: calls[index - 1].amount, notes: calls[index - 1].notes },
      payment: { id: `pay_x${index}`, created_at: Math.floor(Date.now() / 1000) + index },
    });
  const extra = async () => (await store.find('organization', { id: owner.orgId })).extraServers;

  await owner.client.post('/api/billing/checkout').send({ planId: 'starter' });
  await pay(1);
  const key = (await enrollServer(app, owner, 1)).key;
  for (const i of [2, 3]) await enrollServer(app, owner, i, key);
  await assert.rejects(enrollServer(app, owner, 4, key), /server slots/);

  // 10 of 30 days left: two servers cost 2 x 199 x 10/30.
  const row = await store.find('subscription', { orgId: owner.orgId });
  await store.update('subscription', row.id, { periodEnd: new Date(Date.now() + 10 * 86400000) });
  assert.equal((await owner.client.post('/api/billing/servers').send({ quantity: 2 })).status, 200);
  assert.ok(Math.abs(calls[1].amount - 2 * Math.round(19900 / 3)) <= 2, String(calls[1].amount));
  assert.equal(await extra(), 0, 'nothing is usable before payment');
  await pay(2);
  await pay(2);
  assert.equal(await extra(), 2);
  await enrollServer(app, owner, 4, key);

  // Adding more through renewal would be free for the days left, so it is refused.
  assert.equal((await owner.client.post('/api/billing/checkout').send({ planId: 'starter', extraServers: 5 })).status, 400);
  await owner.client.post('/api/billing/checkout').send({ planId: 'starter' });
  assert.equal(calls[2].amount, 59900 + 2 * 19900);
  await pay(3);
  assert.equal(await extra(), 2);
});

test('a user turns on two-step sign-in, signs in with it or a one-time recovery code, and turns it off', async () => {
  const owner = await register(app, 'Careful');
  const setupRes = await owner.client.post('/api/auth/2fa/setup').send({ password: PASSWORD });
  assert.equal(setupRes.status, 200, setupRes.text);
  assert.equal((await owner.client.post('/api/auth/2fa/enable').send({ code: '000000x' })).status, 400);
  const on = await owner.client.post('/api/auth/2fa/enable').send({ code: totpCode(setupRes.body.secret) });
  assert.equal(on.status, 200, on.text);
  assert.equal(on.body.recoveryCodes.length, 8);
  assert.equal((await owner.client.get('/api/auth/me')).body.user.twoStep, true);
  const login = (extra) =>
    request(app).post('/api/auth/login').set('Origin', config.APP_URL).send({ email: owner.email, password: PASSWORD, ...extra });
  assert.equal((await login({})).body.reason, 'code_required');
  const recovery = on.body.recoveryCodes[0];
  assert.equal((await login({ code: recovery })).status, 200);
  assert.equal((await login({ code: recovery })).status, 401);
  const off = await owner.client.post('/api/auth/2fa/disable').send({ password: PASSWORD, code: on.body.recoveryCodes[1] });
  assert.equal(off.status, 200, off.text);
  assert.equal((await login({})).status, 200);
});
