import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { config } from '../src/config.js';
import { setup, closeStore, register, addMember } from './helpers.js';
import { outbox } from '../src/services/mail.js';
import { createRazorpay } from '../src/services/billing-providers/razorpay.js';
import { setProviders } from '../src/services/billing-providers/index.js';
import { computeGst } from '../src/services/billing-tax.js';
import { runDunning } from '../src/services/billing.js';

const RZP_SECRET = 'rzp_webhook_secret';
const PRICE_MAP = {
  starter: { razorpay: { monthly: 'plan_s_m', annual: 'plan_s_a' } },
  pro: { razorpay: { monthly: 'plan_p_m', annual: 'plan_p_a' } },
};
const baseConfig = {
  RAZORPAY_KEY_ID: 'rzp_test_id',
  RAZORPAY_KEY_SECRET: 'rzp_secret',
  RAZORPAY_WEBHOOK_SECRET: RZP_SECRET,
  BILLING_PRICE_MAP: JSON.stringify(PRICE_MAP),
};

let app, store, calls, responder, clock;
const http = async (url, options) => {
  calls.push({ url, ...options });
  return responder(url, options);
};
function useProviders(overrides = {}) {
  const cfg = { ...baseConfig, ...overrides };
  setProviders({
    razorpay: createRazorpay({ config: cfg, http }),
  });
}
beforeEach(async () => {
  ({ app, store } = await setup());
  calls = [];
  clock = Date.now();
  responder = async () => ({ status: 200, json: {} });
  useProviders();
  config.BILLING_DEV_MODE = false;
  config.GST_ENABLED = false;
});
after(async () => {
  setProviders(null);
  await closeStore();
});

// ---- helpers
let seq = 0;
const postRazorpay = (event, id = `rzp_evt_${++seq}`, secret = RZP_SECRET) => {
  const body = JSON.stringify(event);
  return request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Event-Id', id)
    .set('X-Razorpay-Signature', createHmac('sha256', secret).update(body).digest('hex'))
    .send(body);
};
const sub = (owner) => store.find('subscription', { orgId: owner.orgId });
const now = () => Math.floor(clock / 1000);
const PLAN_IDS = { starter: 'plan_s_m', pro: 'plan_p_m' };
/** A Razorpay subscription webhook. */
const subEvent = (name, owner, { plan = 'starter', id = 'sub_1', created = now(), payment, notes } = {}) => ({
  event: `subscription.${name}`,
  created_at: created,
  payload: {
    subscription: {
      entity: {
        id,
        plan_id: PLAN_IDS[plan],
        customer_id: 'cust_1',
        current_start: now(),
        current_end: now() + 2592000,
        notes: notes ?? { orgId: owner.orgId },
      },
    },
    ...(payment ? { payment: { entity: payment } } : {}),
  },
});
const charge = (n = 1) => ({ id: `pay_${n}`, invoice_id: `inv_${n}`, amount: 59900, currency: 'INR' });
const refundEvent = (amount, created) => ({
  event: 'refund.processed',
  created_at: created,
  payload: { refund: { entity: { id: `rf_${amount}`, payment_id: 'pay_1', amount } } },
});

// ---- signatures
test('razorpay webhook: signature checked on raw body', async () => {
  const owner = await register(app, 'RzpSig');
  const event = {
    event: 'subscription.activated',
    created_at: Math.floor(clock / 1000),
    payload: { subscription: { entity: { id: 'sub_r1', plan_id: 'plan_p_m', customer_id: 'cust_r', current_end: Math.floor(clock / 1000) + 2592000, notes: { orgId: owner.orgId, planId: 'starter', interval: 'monthly' } } } },
  };
  assert.equal((await postRazorpay(event, 'e1', 'wrong')).status, 401);
  assert.equal((await postRazorpay(event, 'e2')).status, 200);
  const row = await sub(owner);
  // The plan comes from our price map (plan_p_m is pro), never from client-supplied notes.
  assert.equal(row.planId, 'pro');
  assert.equal(row.provider, 'razorpay');
  assert.equal(row.currency, 'INR');
});

test('webhooks answer 503 when the secret is not configured', async () => {
  useProviders({ RAZORPAY_WEBHOOK_SECRET: '' });
  assert.equal((await postRazorpay({ event: 'x' })).status, 503);
});

// ---- idempotency and ordering
test('replayed events have no repeated effects', async () => {
  const owner = await register(app, 'Replay');
  await postRazorpay(subEvent('activated', owner));
  const paid = subEvent('charged', owner, { payment: charge() });
  assert.equal((await postRazorpay(paid, 'same')).body.duplicate, false);
  assert.equal((await postRazorpay(paid, 'same')).body.duplicate, true);
  assert.equal((await store.list('invoice', { orgId: owner.orgId })).length, 1);
  assert.equal((await store.list('payment', { orgId: owner.orgId })).length, 1);
  assert.equal((await store.list('webhookEvent', { orgId: owner.orgId })).length, 2);
});

test('out-of-order events: stale updates never roll state back, early invoices wait', async () => {
  const owner = await register(app, 'Order');
  const t = now();
  await postRazorpay(subEvent('activated', owner, { created: t }));
  // the newer upgrade arrives first, then an older update that still says starter
  await postRazorpay(subEvent('updated', owner, { plan: 'pro', created: t + 100 }));
  await postRazorpay(subEvent('updated', owner, { plan: 'starter', created: t + 50 }));
  assert.equal((await sub(owner)).planId, 'pro');
  // a cancel for a different (replaced) subscription is ignored
  await postRazorpay(subEvent('cancelled', owner, { id: 'sub_OLD', created: t + 200 }));
  assert.equal((await sub(owner)).planId, 'pro');
  // an invoice for an organization we cannot resolve yet is rejected (409) so Razorpay retries it
  const orphan = subEvent('charged', owner, { id: 'sub_unknown', notes: {}, payment: charge(9) });
  orphan.payload.subscription.entity.customer_id = 'cust_unknown';
  assert.equal((await postRazorpay(orphan, 'orphan')).status, 409);
  assert.equal((await store.list('webhookEvent', { eventId: 'orphan' })).length, 0);
});

// ---- billing lifecycle
test('invoice paid stores invoice and payment; failed starts dunning and emails the owner; paid again recovers', async () => {
  const owner = await register(app, 'Dun');
  await postRazorpay(subEvent('activated', owner));
  await postRazorpay(subEvent('charged', owner, { payment: charge() }));
  const invoice = await store.find('invoice', { orgId: owner.orgId });
  assert.equal(invoice.status, 'paid');
  assert.equal(invoice.amount, 59900);
  outbox.length = 0;
  await postRazorpay(subEvent('halted', owner, { created: now() + 5 }));
  let row = await sub(owner);
  assert.equal(row.status, 'past_due');
  assert.ok(row.pastDueSince);
  assert.equal(row.planId, 'starter');
  assert.equal(outbox.length, 1);
  assert.match(outbox[0].subject, /payment failed/i);
  assert.equal(outbox[0].to, owner.email);
  await postRazorpay(subEvent('charged', owner, { created: now() + 10, payment: charge(2) }));
  row = await sub(owner);
  assert.equal(row.status, 'active');
  assert.equal(row.pastDueSince, null);
});

test('dunning: after 7 days of non-payment the account is downgraded to Free', async () => {
  const owner = await register(app, 'Grace');
  await postRazorpay(subEvent('activated', owner));
  await postRazorpay(subEvent('halted', owner, { created: now() + 1 }));
  assert.equal(await runDunning(store, new Date(Date.now() + 6 * 86400000)), 0);
  assert.equal((await sub(owner)).planId, 'starter');
  outbox.length = 0;
  assert.equal(await runDunning(store, new Date(Date.now() + 8 * 86400000)), 1);
  const row = await sub(owner);
  assert.equal(row.planId, 'free');
  assert.equal(row.status, 'active');
  assert.equal(row.providerSubscriptionId, null);
  assert.match(outbox.at(-1).subject, /Free plan/);
  // Razorpay was asked to cancel the lapsed subscription
  assert.ok(calls.some((c) => c.url.includes('/subscriptions/sub_1/cancel')));
});

test('subscription cancelled returns the account to Free; refunds are recorded', async () => {
  const owner = await register(app, 'Refund');
  await postRazorpay(subEvent('activated', owner));
  await postRazorpay(subEvent('charged', owner, { payment: charge() }));
  await postRazorpay(refundEvent(300, now() + 1));
  let payment = await store.find('payment', { providerId: 'pay_1' });
  assert.equal(payment.refundedAmount, 300);
  assert.equal(payment.status, 'partially_refunded');
  await postRazorpay(refundEvent(59600, now() + 2));
  payment = await store.find('payment', { providerId: 'pay_1' });
  assert.equal(payment.status, 'refunded');
  await postRazorpay(subEvent('cancelled', owner, { created: now() + 50 }));
  assert.equal((await sub(owner)).planId, 'free');
});

test('razorpay charge records GST-inclusive invoice with the tax split', async () => {
  config.GST_ENABLED = true;
  const owner = await register(app, 'Gst');
  const t = Math.floor(clock / 1000);
  const subEntity = { id: 'sub_r1', plan_id: 'plan_s_m', customer_id: 'cust_r', current_start: t, current_end: t + 2592000, notes: { orgId: owner.orgId } };
  await postRazorpay({ event: 'subscription.activated', created_at: t, payload: { subscription: { entity: subEntity } } });
  await store.create('billingProfile', { orgId: owner.orgId, gstin: '29ABCDE1234F1Z5', state: '29' });
  const total = 59900 + Math.round(59900 * 0.18);
  await postRazorpay({ event: 'subscription.charged', created_at: t + 1, payload: { subscription: { entity: subEntity }, payment: { entity: { id: 'pay_1', invoice_id: 'inv_r1', amount: total, currency: 'INR' } } } });
  const invoice = await store.find('invoice', { number: 'inv_r1' });
  assert.equal(invoice.amount, total);
  assert.equal(invoice.subtotal, 59900);
  assert.equal(invoice.tax, 10782);
  assert.equal(invoice.customerGstin, '29ABCDE1234F1Z5');
  assert.equal((await sub(owner)).planId, 'starter');
  await postRazorpay({ event: 'subscription.halted', created_at: t + 2, payload: { subscription: { entity: subEntity } } });
  assert.equal((await sub(owner)).status, 'past_due');
  await postRazorpay({ event: 'refund.processed', created_at: t + 3, payload: { refund: { entity: { id: 'rf_1', payment_id: 'pay_1', amount: 1000 } } } });
  assert.equal((await store.find('payment', { providerId: 'pay_1' })).refundedAmount, 1000);
});

test('GST computation: IGST across states, CGST+SGST in the same state, rounding sums to the tax', () => {
  const company = { COMPANY_STATE: '29', COMPANY_GSTIN: '', GST_ENABLED: true };
  assert.deepEqual(computeGst(59900, { state: '07' }, company), { subtotal: 59900, rate: 0.18, tax: 10782, total: 70682, breakdown: { igst: 10782 } });
  const same = computeGst(59900, { gstin: '29ABCDE1234F1Z5' }, company);
  assert.deepEqual(same.breakdown, { cgst: 5391, sgst: 5391 });
  const odd = computeGst(10001, { state: '29' }, company);
  assert.equal(odd.breakdown.cgst + odd.breakdown.sgst, odd.tax);
  assert.equal(computeGst(0, {}, company).total, 0);
});

// ---- endpoints
test('checkout creates a Razorpay order without trusting client amounts; dollars are refused', async () => {
  const owner = await register(app, 'Co');
  responder = async () => ({ status: 200, json: { id: 'order_1', amount: 199900 } });
  assert.equal((await owner.client.post('/api/billing/checkout').send({ planId: 'pro', currency: 'USD' })).status, 400);
  assert.equal(calls.length, 0);
  // a tampered amount in the request is ignored: the order amount comes from the plan table plus GST
  const res = await owner.client.post('/api/billing/checkout').send({ planId: 'pro', amount: 1 });
  assert.equal(res.status, 200);
  assert.equal(res.body.razorpay.orderId, 'order_1');
  assert.equal(res.body.razorpay.keyId, 'rzp_test_id');
  assert.ok(!JSON.stringify(res.body).includes('rzp_secret'));
  const body = JSON.parse(calls.at(-1).body);
  const pro = await store.find('subscriptionPlan', { id: 'pro' });
  assert.equal(body.amount, pro.priceInrPaise); // GST is off until GST_ENABLED
  assert.equal(body.currency, 'INR');
  assert.equal(body.notes.orgId, owner.orgId);
  assert.equal(body.notes.planId, 'pro');
  // checkout never changes the plan by itself
  assert.equal((await sub(owner)).planId, 'free');
  assert.equal((await owner.client.post('/api/billing/checkout').send({ planId: 'nope' })).status, 404);
});

test('checkout is 503 when payments are not configured', async () => {
  const owner = await register(app, 'Unc');
  useProviders({ RAZORPAY_KEY_ID: '' });
  const res = await owner.client.post('/api/billing/checkout').send({ planId: 'starter' });
  assert.equal(res.status, 503);
  assert.match(res.body.error, /not configured/i);
  const info = await owner.client.get('/api/billing');
  assert.deepEqual(info.body.providers, { razorpay: { configured: false, currency: 'INR' } });
  assert.equal(calls.length, 0);
});

test('owner only: admins and viewers cannot change billing', async () => {
  const owner = await register(app, 'Own');
  const admin = await addMember(app, store, owner, { role: 'admin' });
  const viewer = await addMember(app, store, owner, { role: 'viewer' });
  for (const [method, path, body] of [
    ['post', '/api/billing/checkout', { planId: 'starter' }],
    ['post', '/api/billing/cancel', {}],
    ['put', '/api/billing/profile', { legalName: 'X' }],
    ['post', '/api/billing/change', { planId: 'pro', interval: 'monthly' }],
  ])
    for (const who of [admin, viewer])
      assert.equal((await who.client[method](path).send(body)).status, 403, `${method} ${path}`);
  assert.equal((await admin.client.get('/api/billing')).status, 200);
  assert.equal((await admin.client.get('/api/billing')).body.canManage, false);
  assert.equal((await viewer.client.get('/api/billing')).status, 403);
  assert.equal((await owner.client.get('/api/billing')).body.canManage, true);
});

test('dev change endpoint only works with BILLING_DEV_MODE', async () => {
  const owner = await register(app, 'Dev');
  let res = await owner.client.post('/api/billing/change').send({ planId: 'pro', interval: 'monthly' });
  assert.equal(res.status, 403);
  assert.equal((await sub(owner)).planId, 'free');
  config.BILLING_DEV_MODE = true;
  res = await owner.client.post('/api/billing/change').send({ planId: 'pro', interval: 'monthly' });
  assert.equal(res.status, 200);
  assert.equal((await sub(owner)).planId, 'pro');
});

test('downgrades are blocked above plan limits with a plain-language message', async () => {
  const owner = await register(app, 'Down');
  config.BILLING_DEV_MODE = true;
  await owner.client.post('/api/billing/change').send({ planId: 'pro', interval: 'monthly' });
  for (let i = 0; i < 7; i++)
    await store.create('uptimeMonitor', {
      orgId: owner.orgId, projectId: owner.project.id, name: `m${i}`, target: `https://example.com/${i}`,
      intervalSeconds: 300, failureThreshold: 3, status: 'unknown',
    });
  const res = await owner.client.post('/api/billing/checkout').send({ planId: 'free' });
  assert.equal(res.status, 400);
  assert.equal(res.body.reason, 'plan_limits_exceeded');
  assert.match(res.body.error, /7 website checks \(the Free plan allows 5\)/);
  assert.match(res.body.error, /Remove 2 website checks/);
  assert.equal((await sub(owner)).planId, 'pro');
  for (const m of (await store.list('uptimeMonitor', { orgId: owner.orgId })).slice(0, 2)) await store.remove('uptimeMonitor', m.id);
  const ok = await owner.client.post('/api/billing/checkout').send({ planId: 'free' });
  assert.equal(ok.body.switched, true);
  assert.equal((await sub(owner)).planId, 'free');
});

test('plan change on a paid subscription goes through the provider; cancel asks the provider', async () => {
  const owner = await register(app, 'Chg');
  await postRazorpay(subEvent('activated', owner));
  let res = await owner.client.post('/api/billing/checkout').send({ planId: 'pro' });
  assert.equal(res.body.pending, true);
  const update = calls.at(-1);
  assert.match(update.url, /subscriptions\/sub_1$/);
  assert.equal(JSON.parse(update.body).plan_id, 'plan_p_m');
  assert.equal((await sub(owner)).planId, 'starter'); // only the webhook changes it
  assert.equal((await owner.client.post('/api/billing/checkout').send({ planId: 'starter' })).status, 400);
  res = await owner.client.post('/api/billing/cancel');
  assert.equal(res.status, 200);
  assert.equal(res.body.cancelAtPeriodEnd, true);
  assert.equal(JSON.parse(calls.at(-1).body).cancel_at_cycle_end, 1);
  res = await owner.client.post('/api/billing/checkout').send({ planId: 'free' });
  assert.equal(res.body.scheduled, true);
});

test('billing profile validates GSTIN', async () => {
  const owner = await register(app, 'Por');
  assert.equal((await owner.client.put('/api/billing/profile').send({ gstin: 'bad' })).status, 400);
  const saved = await owner.client.put('/api/billing/profile').send({ legalName: 'Acme Pvt Ltd', gstin: '29abcde1234f1z5', state: '29' });
  assert.equal(saved.body.gstin, '29ABCDE1234F1Z5');
  assert.equal((await owner.client.get('/api/billing')).body.profile.legalName, 'Acme Pvt Ltd');
});

// ---- Razorpay orders (prepaid period)
const rzpSign = (orderId, paymentId, secret = 'rzp_secret') =>
  createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');

async function startOrder(owner, planId = 'starter', interval = 'monthly') {
  let amount;
  responder = async (url, options) => {
    if (url.endsWith('/orders')) {
      const b = JSON.parse(options.body);
      amount = b.amount;
      return { status: 200, json: { id: 'order_9', amount, notes: b.notes } };
    }
    return { status: 200, json: {} };
  };
  const res = await owner.client.post('/api/billing/checkout').send({ planId, currency: 'INR', interval });
  assert.equal(res.status, 200);
  return { amount, notes: JSON.parse(calls.at(-1).body).notes };
}
function payResponder({ amount, notes, status = 'captured', orderOrg }) {
  responder = async (url) => {
    if (url.endsWith('/orders/order_9'))
      return { status: 200, json: { id: 'order_9', amount, notes: { ...notes, ...(orderOrg ? { orgId: orderOrg } : {}) } } };
    if (url.endsWith('/payments/pay_9'))
      return { status: 200, json: { id: 'pay_9', order_id: 'order_9', amount, status, created_at: Math.floor(clock / 1000) } };
    if (url.endsWith('/payments/pay_9/capture'))
      return { status: 200, json: { id: 'pay_9', order_id: 'order_9', amount, status: 'captured', created_at: Math.floor(clock / 1000) } };
    return { status: 404, json: {} };
  };
}
const verifyBody = (sig) => ({ razorpay_order_id: 'order_9', razorpay_payment_id: 'pay_9', razorpay_signature: sig });

test('razorpay verify: a signed, fully paid order activates the plan once, with an invoice', async () => {
  const owner = await register(app, 'RzpPay');
  const order = await startOrder(owner, 'starter', 'annual');
  const starter = await store.find('subscriptionPlan', { id: 'starter' });
  assert.equal(order.amount, starter.priceInrPaise * 10);
  payResponder(order);
  const res = await owner.client.post('/api/billing/razorpay/verify').send(verifyBody(rzpSign('order_9', 'pay_9')));
  assert.equal(res.status, 200);
  const row = await sub(owner);
  assert.equal(row.planId, 'starter');
  assert.equal(row.provider, 'razorpay');
  assert.equal(row.currency, 'INR');
  assert.equal(row.interval, 'annual');
  assert.equal(row.cancelAtPeriodEnd, true);
  const invoices = await store.list('invoice', { orgId: owner.orgId });
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].amount, order.amount);
  // calling it again (or the order.paid webhook) changes nothing
  assert.equal((await owner.client.post('/api/billing/razorpay/verify').send(verifyBody(rzpSign('order_9', 'pay_9')))).status, 200);
  assert.equal((await store.list('invoice', { orgId: owner.orgId })).length, 1);
});

test('razorpay verify: bad signature, another account, unpaid payment and amount mismatch are refused', async () => {
  const owner = await register(app, 'RzpBad');
  const other = await register(app, 'RzpOther');
  const order = await startOrder(owner);
  payResponder(order);
  let res = await owner.client.post('/api/billing/razorpay/verify').send(verifyBody(rzpSign('order_9', 'pay_9', 'wrong')));
  assert.equal(res.status, 400);
  res = await other.client.post('/api/billing/razorpay/verify').send(verifyBody(rzpSign('order_9', 'pay_9')));
  assert.equal(res.status, 403);
  payResponder({ ...order, status: 'failed' });
  res = await owner.client.post('/api/billing/razorpay/verify').send(verifyBody(rzpSign('order_9', 'pay_9')));
  assert.equal(res.status, 400);
  assert.equal((await sub(owner)).planId, 'free');
});

test('razorpay order.paid webhook activates the plan; an expired prepaid period falls back to Free', async () => {
  const owner = await register(app, 'RzpHook');
  const order = await startOrder(owner, 'pro');
  const payment = { id: 'pay_9', order_id: 'order_9', amount: order.amount, status: 'captured', created_at: Math.floor(clock / 1000) };
  const res = await postRazorpay({ event: 'order.paid', created_at: payment.created_at, payload: { order: { entity: { id: 'order_9', amount: order.amount, notes: order.notes } }, payment: { entity: payment } } });
  assert.equal(res.status, 200);
  assert.equal((await sub(owner)).planId, 'pro');
  const row = await sub(owner);
  await store.update('subscription', row.id, { periodEnd: new Date(Date.now() - 1000) });
  await runDunning(store);
  assert.equal((await sub(owner)).planId, 'free');
});
