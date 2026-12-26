import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { assert } from '../lib/errors.js';
import { permit, audit } from '../services/auth.js';
import {
  billingProvider,
  downgradeProblems,
  assertCanSwitch,
  processProviderEvent,
  applyRazorpayOrderPayment,
  razorpayOrderTotals,
  extraServerPriceNow,
  canBuyServers,
  planChanged,
  GRACE_DAYS,
} from '../services/billing.js';
import { computeGst, gstRate, GSTIN_PATTERN } from '../services/billing-tax.js';
import { setStoragePacks, storageReport } from '../services/storage.js';
import { MAX_STORAGE_PACKS } from '../services/otel-usage.js';
import { getProviders } from '../services/billing-providers/index.js';

const text = (max) => z.string().trim().max(max);
const profileSchema = z
  .object({
    legalName: text(150),
    email: z.union([z.string().trim().email().max(200), z.literal('')]),
    country: text(2),
    state: text(2),
    gstin: z.union([
      z.string().trim().toUpperCase().regex(GSTIN_PATTERN, 'Enter a valid 15-character GSTIN.'),
      z.literal(''),
    ]),
    address: text(500),
  })
  .partial()
  .strict();
const emptyProfile = { legalName: '', email: '', country: '', state: '', gstin: '', address: '' };
const publicProfile = (row) => (row ? { ...emptyProfile, ...pick(row) } : { ...emptyProfile });
const pick = ({ legalName, email, country, state, gstin, address }) => ({
  legalName,
  email,
  country,
  state,
  gstin,
  address,
});
const returnUrl = (state) =>
  `${config.APP_URL.replace(/\/$/, '')}/settings/billing?checkout=${state}`;

export function billingRoutes(store) {
  const router = Router();

  router.get('/billing', permit('owner', 'admin'), async (req, res) => {
    const { orgId, membership } = req.context;
    const invoices = (await store.list('invoice', { orgId })).sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
    );
    const providers = getProviders();
    const subscription = await store.find('subscription', { orgId });
    const plan = await store.find('subscriptionPlan', { id: subscription.planId });
    const canBuy = canBuyServers(plan, subscription);
    res.json({
      servers: {
        included: plan.includedServers,
        extra: (await store.find('organization', { id: orgId }))?.extraServers ?? 0,
        canBuy,
        // Before GST, for the rest of the paid period.
        priceNow: canBuy ? extraServerPriceNow(plan, subscription) : null,
        renewable: subscription.provider === 'razorpay' && !subscription.providerSubscriptionId && plan.id !== 'free',
      },
      plans: await store.list('subscriptionPlan'),
      subscription,
      invoices,
      provider: billingProvider.name,
      providers: {
        razorpay: { configured: providers.razorpay.configured, currency: 'INR' },
      },
      defaultCurrency: 'INR',
      devMode: config.BILLING_DEV_MODE,
      gst: { rate: gstRate() },
      graceDays: GRACE_DAYS,
      profile: publicProfile(await store.find('billingProfile', { orgId })),
      canManage: membership.role === 'owner',
    });
  });

  // Storage usage and estimate: every member may look, only the owner changes the add-on.
  router.get('/storage', async (req, res) => {
    const { orgId, membership } = req.context;
    res.json({
      ...(await storageReport(store, orgId)),
      canManage: membership.role === 'owner',
      canBuy: config.BILLING_DEV_MODE,
    });
  });
  router.put('/billing/storage', permit('owner'), async (req, res) => {
    const { packs } = z
      .object({ packs: z.number().int().min(0).max(MAX_STORAGE_PACKS) })
      .strict()
      .parse(req.body);
    const { orgId } = req.context;
    const current = (await store.find('organization', { id: orgId }))?.storagePacks ?? 0;
    // Online charging for packs is not built yet: adding is development mode only. Removing is always allowed.
    assert(
      packs <= current || config.BILLING_DEV_MODE,
      503,
      "Extra storage can't be bought online yet. Contact support to add it.",
    );
    const change = await setStoragePacks(store, orgId, packs);
    await audit(store, req.context, 'billing.storage_changed', `${change.packs} storage packs`, {
      from: change.before,
      to: change.packs,
    });
    res.json({
      ...(await storageReport(store, orgId)),
      canManage: true,
      canBuy: config.BILLING_DEV_MODE,
    });
  });

  router.get('/billing/profile', permit('owner', 'admin'), async (req, res) =>
    res.json(publicProfile(await store.find('billingProfile', { orgId: req.context.orgId }))),
  );
  router.put('/billing/profile', permit('owner'), async (req, res) => {
    const input = profileSchema.parse(req.body);
    const { orgId } = req.context;
    const row = await store.find('billingProfile', { orgId });
    const saved = row
      ? await store.update('billingProfile', row.id, input)
      : await store.create('billingProfile', { orgId, ...input });
    await audit(
      store,
      req.context,
      'billing.profile_updated',
      saved.legalName || 'billing profile',
    );
    res.json(publicProfile(saved));
  });

  router.post('/billing/checkout', permit('owner'), async (req, res) => {
    const input = z
      .object({
        planId: z.string().min(1).max(100),
        interval: z.enum(['monthly', 'annual']).default('monthly'),
        currency: z.literal('INR').default('INR'), // rupees only
        extraServers: z.number().int().min(0).max(500).optional(),
      })
      .parse(req.body);
    const { orgId, user } = req.context;
    const plan = await store.find('subscriptionPlan', { id: input.planId });
    assert(plan, 404, 'Plan not found.');
    const subscription = await store.find('subscription', { orgId });
    assertCanSwitch(await downgradeProblems(store, orgId, plan), plan);

    if (plan.id === 'free') {
      if (subscription.providerSubscriptionId) {
        const provider = getProviders()[subscription.provider];
        assert(
          provider?.configured,
          503,
          'Payments are not configured yet. Please contact support.',
        );
        await provider.cancelSubscription({ subscriptionId: subscription.providerSubscriptionId });
        await store.update('subscription', subscription.id, { cancelAtPeriodEnd: true });
        await audit(store, req.context, 'subscription.downgrade_scheduled', plan.name);
        return res.json({ scheduled: true, effectiveAt: subscription.periodEnd });
      }
      if (subscription.planId !== 'free')
        await store.update('subscription', subscription.id, {
          planId: 'free',
          status: 'active',
          cancelAtPeriodEnd: false,
          pastDueSince: null,
          periodEnd: new Date(Date.now() + 3650 * 86400000),
        });
      await planChanged(store, orgId);
      await audit(store, req.context, 'subscription.changed', plan.name);
      return res.json({ switched: true });
    }

    const provider = getProviders().razorpay;
    assert(provider.configured, 503, 'Payments are not configured yet. Please contact support.');
    assert(
      !subscription.providerSubscriptionId || subscription.provider === provider.name,
      409,
      'Your current plan is billed in another way. Please contact support to change it.',
    );

    // INR: one Razorpay order per billing period. The amount comes from our plan table plus GST, never from the request.
    if (!subscription.providerSubscriptionId) {
      const profile = await store.find('billingProfile', { orgId });
      const owned = (await store.find('organization', { id: orgId }))?.extraServers ?? 0;
      const samePlan = subscription.planId === plan.id;
      const extraServers = plan.extraServerInrPaise > 0 ? (input.extraServers ?? (samePlan ? owned : 0)) : 0;
      // More slots in the middle of paid time would be free until it ends: those are bought separately.
      assert(
        !(samePlan && subscription.periodEnd > new Date() && extraServers > owned),
        400,
        'To add servers to your current plan, use "Add servers".',
      );
      const totals = razorpayOrderTotals(plan, input.interval, profile, extraServers);
      const order = await provider.createOrder({
        amount: totals.total,
        receipt: `yk_${Date.now().toString(36)}_${orgId.slice(0, 8)}`,
        notes: {
          orgId,
          planId: plan.id,
          interval: input.interval,
          extraServers: String(extraServers),
          subtotal: String(totals.subtotal),
          tax: String(totals.tax),
        },
      });
      await audit(store, req.context, 'subscription.checkout_started', plan.name, {
        provider: 'razorpay',
        orderId: order.id,
      });
      return res.json({
        razorpay: {
          keyId: provider.keyId,
          orderId: order.id,
          amount: order.amount,
          currency: 'INR',
          name: 'YuktiOps',
          description:
            `${plan.name} plan, ${input.interval === 'annual' ? 'yearly' : 'monthly'} ${totals.tax ? '(incl. GST)' : ''}`.trim(),
          prefill: { email: profile?.email || user.email },
        },
      });
    }

    // An older auto-renewing Razorpay subscription: change its plan there.
    const priceId = provider.priceId(plan.id, input.interval);
    assert(priceId, 503, 'This plan cannot be bought online yet. Please contact support.');
    assert(
      !(plan.id === subscription.planId && input.interval === subscription.interval),
      400,
      'You are already on this plan.',
    );
    const current = await store.find('subscriptionPlan', { id: subscription.planId });
    const upgrade =
      plan.priceInrPaise * (input.interval === 'annual' ? 10 : 1) >
      current.priceInrPaise * (subscription.interval === 'annual' ? 10 : 1);
    await provider.changePlan({
      subscriptionId: subscription.providerSubscriptionId,
      priceId,
      planId: plan.id,
      interval: input.interval,
      atCycleEnd: !upgrade,
    });
    await audit(store, req.context, 'subscription.change_requested', plan.name);
    res.json({
      pending: true,
      message: upgrade
        ? 'Your plan change was sent to the payment provider. It will show here in a few seconds.'
        : 'Your plan will change at the end of the current billing period.',
    });
  });

  // More server slots for the rest of the paid period: paid first, then usable.
  router.post('/billing/servers', permit('owner'), async (req, res) => {
    const { quantity } = z.object({ quantity: z.number().int().min(1).max(500) }).strict().parse(req.body);
    const { orgId, user } = req.context;
    const subscription = await store.find('subscription', { orgId });
    const plan = await store.find('subscriptionPlan', { id: subscription.planId });
    assert(
      canBuyServers(plan, subscription),
      400,
      'Extra servers can be added to a running paid plan. Buy or renew a plan first.',
    );
    const razorpay = getProviders().razorpay;
    assert(razorpay.configured, 503, 'Payments are not configured yet. Please contact support.');
    const profile = await store.find('billingProfile', { orgId });
    const totals = computeGst(extraServerPriceNow(plan, subscription) * quantity, profile || {});
    assert(totals.total >= 100, 400, 'Your plan is about to end. Renew it with the extra servers instead.');
    const order = await razorpay.createOrder({
      amount: totals.total,
      receipt: `ys_${Date.now().toString(36)}_${orgId.slice(0, 8)}`,
      notes: { kind: 'servers', orgId, quantity: String(quantity), subtotal: String(totals.subtotal) },
    });
    await audit(store, req.context, 'billing.servers_checkout_started', `${quantity} servers`, { orderId: order.id });
    res.json({
      razorpay: {
        keyId: razorpay.keyId,
        orderId: order.id,
        amount: order.amount,
        currency: 'INR',
        name: 'YuktiOps',
        description: `${quantity} extra server${quantity === 1 ? '' : 's'} until your plan ends`,
        prefill: { email: profile?.email || user.email },
      },
    });
  });

  // After the Razorpay popup: check the signature, then ask Razorpay what was really paid before changing the plan.
  router.post('/billing/razorpay/verify', permit('owner'), async (req, res) => {
    const input = z
      .object({
        razorpay_order_id: z.string().min(1).max(100),
        razorpay_payment_id: z.string().min(1).max(100),
        razorpay_signature: z.string().min(1).max(200),
      })
      .strict()
      .parse(req.body);
    const razorpay = getProviders().razorpay;
    assert(razorpay.configured, 503, 'Payments are not configured yet. Please contact support.');
    razorpay.verifyPaymentSignature({
      orderId: input.razorpay_order_id,
      paymentId: input.razorpay_payment_id,
      signature: input.razorpay_signature,
    });
    const [order, found] = await Promise.all([
      razorpay.fetchOrder(input.razorpay_order_id),
      razorpay.fetchPayment(input.razorpay_payment_id),
    ]);
    assert(
      order.notes?.orgId === req.context.orgId,
      403,
      'This payment belongs to another account.',
    );
    assert(
      found.order_id === order.id &&
        found.amount === order.amount &&
        ['captured', 'authorized'].includes(found.status),
      400,
      'This payment was not completed.',
    );
    const payment =
      found.status === 'authorized' ? await razorpay.capturePayment(found.id, found.amount) : found;
    const forServers = order.notes.kind === 'servers';
    assert(forServers || (await store.find('subscriptionPlan', { id: order.notes.planId })), 404, 'Plan not found.');
    await applyRazorpayOrderPayment(store, { order, payment });
    await audit(
      store,
      req.context,
      forServers ? 'billing.servers_added' : 'subscription.changed',
      forServers ? `${order.notes.quantity} servers` : order.notes.planId,
      { provider: 'razorpay', orderId: order.id },
    );
    res.json({ paid: true, planId: order.notes.planId });
  });

  router.post('/billing/cancel', permit('owner'), async (req, res) => {
    const row = await store.find('subscription', { orgId: req.context.orgId });
    assert(row.planId !== 'free', 400, 'You are on the Free plan, so there is nothing to cancel.');
    if (row.providerSubscriptionId) {
      const provider = getProviders()[row.provider];
      assert(provider?.configured, 503, 'Payments are not configured yet. Please contact support.');
      await provider.cancelSubscription({ subscriptionId: row.providerSubscriptionId });
    }
    const updated = await store.update('subscription', row.id, { cancelAtPeriodEnd: true });
    await audit(store, req.context, 'subscription.cancelled', row.planId);
    res.json(updated);
  });

  // Dev only: switch plans with no payment. Real plan changes happen through verified provider webhooks.
  router.post('/billing/change', permit('owner'), async (req, res) => {
    assert(
      config.BILLING_DEV_MODE,
      403,
      'Plan changes go through checkout. Use the Upgrade button on the Plan & billing page.',
    );
    const input = z
      .object({
        planId: z.string().min(1).max(100),
        interval: z.enum(['monthly', 'annual']),
      })
      .parse(req.body);
    const plan = await store.find('subscriptionPlan', { id: input.planId });
    assert(plan, 404, 'Plan not found.');
    assertCanSwitch(await downgradeProblems(store, req.context.orgId, plan), plan);
    const invoice = await billingProvider.changeSubscription(
      store,
      req.context.orgId,
      plan,
      input.interval,
    );
    await planChanged(store, req.context.orgId);
    await audit(store, req.context, 'subscription.changed', plan.name, { provider: 'mock' });
    res.json({ invoice, message: 'Plan updated. No money was charged (development mode).' });
  });
  return router;
}

/**
 * Provider webhooks. They need the exact raw bytes for signature checks, so this router must be mounted
 * before express.json(). No cookies or CSRF: the signature is the authentication.
 */
export function billingWebhookRoutes(store) {
  const router = Router();
  const raw = express.raw({ type: () => true, limit: '512kb' });
  router.post('/razorpay', raw, async (req, res) => {
    const provider = getProviders().razorpay;
    const event = provider.verifyWebhook(req.body, req.headers);
    if (event.event === 'order.paid') {
      const { order, payment } = event.payload || {};
      const done =
        order?.entity && payment?.entity
          ? await applyRazorpayOrderPayment(store, { order: order.entity, payment: payment.entity })
          : false;
      return res.json({ received: true, ignored: !done });
    }
    const result = await processProviderEvent(store, provider.normalizeEvent(event));
    res.json({ received: true, ...result });
  });
  return router;
}
