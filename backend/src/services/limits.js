import { RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible';
import { assert } from '../lib/errors.js';
import { getRedis } from '../lib/redis.js';
import { storageLimitBytes } from './otel-usage.js';

/**
 * Fixed-window counters shared by every API instance through Redis (rate-limiter-flexible). Counters
 * expire with their window and Redis runs with noeviction, so failure counters (`record`, the login and
 * API-key lockouts) can never be pushed out by a flood of other keys. If Redis is unreachable the call
 * rejects (fails closed with a 500) rather than silently disabling the limit.
 */
export class Limits {
  constructor({ redis = getRedis() } = {}) {
    this.redis = redis;
    this.limiters = new Map(); // "points:seconds" -> RateLimiterRedis
  }
  #limiter(maximum, seconds) {
    const id = `${maximum}:${seconds}`;
    let limiter = this.limiters.get(id);
    if (!limiter)
      this.limiters.set(
        id,
        (limiter = new RateLimiterRedis({
          storeClient: this.redis,
          keyPrefix: 'rl',
          points: maximum,
          duration: seconds,
        })),
      );
    return limiter;
  }
  /** The window length is part of the key, so the same name with another window is a separate counter. */
  #key = (key, seconds) => `${key}|${seconds}`;
  async #consume(key, amount, maximum, seconds) {
    try {
      await this.#limiter(maximum, seconds).consume(this.#key(key, seconds), amount);
      return true;
    } catch (error) {
      if (error instanceof RateLimiterRes) return false;
      throw error;
    }
  }
  /** Count a hit and reject when the window total exceeds `maximum`. */
  async use(key, amount, maximum, seconds = 60) {
    assert(
      await this.#consume(key, amount, maximum, seconds),
      429,
      'Usage limit reached. Please retry after the current window.',
    );
  }
  /** Count a hit without rejecting (used for failed-login counters). */
  async record(key, seconds = 60) {
    await this.#consume(key, 1, Number.MAX_SAFE_INTEGER, seconds);
  }
  /** Reject when the window total has already reached `maximum`, without counting. */
  async assertUnder(key, maximum, seconds, message) {
    const state = await this.#limiter(maximum, seconds).get(this.#key(key, seconds));
    assert(
      (state?.consumedPoints || 0) < maximum,
      429,
      message || 'Too many attempts. Please try again later.',
    );
  }
}

const limitKeys = {
  servers: 'includedServers',
  members: 'members',
  alertRules: 'alertRules',
  monitors: 'monitors',
};
/**
 * Maximum count of a resource a plan allows. Paid plans may add servers beyond the included number
 * (billed per extra server once billing ships), so only the free plan hard-caps servers.
 */
export function planLimit(plan, key) {
  if (key === 'servers' && plan.extraServerInrPaise > 0) return Infinity;
  return plan[limitKeys[key]];
}
/** How many servers may report: what the plan includes plus the slots bought on top (paid plans only). */
export function serverLimit(plan, org) {
  return plan.includedServers + (plan.extraServerInrPaise > 0 ? (org?.extraServers ?? 0) : 0);
}
/** True when the plan switches on a premium feature (`advancedDashboard`, `promMetrics`). */
export function hasFeature(plan, name) {
  const features = plan?.features;
  return Boolean(features && typeof features === 'object' && !Array.isArray(features) && features[name] === true);
}
/**
 * Whether the organization's current subscription includes a feature. An expired or missing subscription
 * includes nothing (no error is thrown).
 */
export async function orgHasFeature(store, orgId, name) {
  try {
    const { plan } = await entitlements(store, orgId);
    return hasFeature(plan, name);
  } catch (error) {
    if (error.status === 402 || error.status === 403) return false;
    throw error;
  }
}
const featureKey = (orgId) => `feat:${orgId}`;
/**
 * `{ planId, planName, features, storageBytes }` of the organization's current subscription, cached in Redis
 * for a short time (hot agent paths: remote_write, logs). `planId` is null when there is no valid subscription.
 * Plan changes drop the entry (`forgetOrgFeatures`), so they apply at once.
 */
export async function orgPlanCached(store, orgId, seconds = 30) {
  const redis = getRedis();
  const hit = await redis.get(featureKey(orgId));
  if (hit) return JSON.parse(hit);
  let value;
  try {
    const { plan } = await entitlements(store, orgId);
    const org = await store.find('organization', { id: orgId });
    value = {
      planId: plan.id,
      planName: plan.name,
      features: plan.features ?? {},
      storageBytes: storageLimitBytes(plan, org?.storagePacks),
    };
  } catch (error) {
    if (error.status !== 402 && error.status !== 403) throw error;
    value = { planId: null, planName: null, features: {} };
  }
  await redis.set(featureKey(orgId), JSON.stringify(value), 'EX', seconds);
  return value;
}
export const forgetOrgFeatures = (orgId) => getRedis().del(featureKey(orgId), pausedKey(orgId), monitorKey(orgId));

const pausedKey = (orgId) => `paused:${orgId}`;
const monitorKey = (orgId) => `pausedmon:${orgId}`;
/** The current plan, or Free when there is no valid subscription. */
async function effectivePlan(store, orgId) {
  try {
    return (await entitlements(store, orgId)).plan;
  } catch (error) {
    if (error.status !== 402 && error.status !== 403) throw error;
    return store.find('subscriptionPlan', { id: 'free' });
  }
}
/** Ids of the rows beyond `limit`, oldest kept. */
const overLimit = (rows, limit) =>
  Number.isFinite(limit)
    ? rows
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt) || String(a.id).localeCompare(String(b.id)))
        .slice(limit)
        .map((r) => r.id)
    : [];
/**
 * Ids of the server resources above the plan's limit, e.g. after a paid plan ended: the oldest servers keep
 * reporting, the rest are paused (nothing is deleted). Cached for a short time; plan changes drop the entry
 * through `forgetOrgFeatures`.
 */
export async function pausedServerIds(store, orgId, seconds = 30) {
  const redis = getRedis();
  const hit = await redis.get(pausedKey(orgId));
  if (hit) return JSON.parse(hit);
  const plan = await effectivePlan(store, orgId);
  const rows = (await store.list('monitoredResource', { orgId, type: 'server' })).filter((r) => !r.deletedAt);
  const ids = overLimit(rows, plan ? serverLimit(plan, await store.find('organization', { id: orgId })) : Infinity);
  await redis.set(pausedKey(orgId), JSON.stringify(ids), 'EX', seconds);
  return ids;
}
/** The same for website checks, plus the shortest interval the plan allows (`minSeconds`). */
export async function monitorLimits(store, orgId, seconds = 30) {
  const redis = getRedis();
  const hit = await redis.get(monitorKey(orgId));
  if (hit) return JSON.parse(hit);
  const plan = await effectivePlan(store, orgId);
  const rows = await store.list('uptimeMonitor', { orgId });
  const value = {
    paused: plan ? overLimit(rows, plan.monitors) : [],
    minSeconds: plan?.minCheckIntervalSeconds ?? 0,
  };
  await redis.set(monitorKey(orgId), JSON.stringify(value), 'EX', seconds);
  return value;
}
/** Rejects with 402 unless the organization's plan includes the feature. */
export async function requireFeature(store, orgId, name, message) {
  const { plan } = await entitlements(store, orgId);
  assert(hasFeature(plan, name), 402, message || `Your ${plan.name} plan does not include this. Upgrade to Pro.`);
  return plan;
}
export async function entitlements(store, orgId) {
  const subscription = await store.find('subscription', { orgId });
  assert(subscription, 403, 'An active subscription is required.');
  const expired = subscription.periodEnd && new Date(subscription.periodEnd) < new Date();
  assert(
    ['trialing', 'active', 'past_due'].includes(subscription.status) &&
      !(expired && (subscription.status === 'trialing' || subscription.cancelAtPeriodEnd)),
    402,
    'Your subscription has expired.',
  );
  if (subscription.status === 'past_due')
    assert(
      Date.now() - new Date(subscription.pastDueSince || subscription.updatedAt).getTime() <
        7 * 86400000,
      402,
      'The payment grace period has ended.',
    );
  const plan = await store.find('subscriptionPlan', { id: subscription.planId });
  assert(plan, 403, 'Subscription plan not found.');
  return { plan, subscription };
}
export async function enforceCount(store, orgId, key, count) {
  const { plan } = await entitlements(store, orgId);
  const limit =
    key === 'servers' ? serverLimit(plan, await store.find('organization', { id: orgId })) : planLimit(plan, key);
  const noun = limit === 1 ? key.replace(/s$/, '') : key; // "1 member", "2 members"
  assert(
    count < limit,
    402,
    key === 'servers' && plan.extraServerInrPaise > 0
      ? `Your ${plan.name} plan has ${limit} server slots. Add more in Settings > Plan & billing.`
      : `Your ${plan.name} plan allows ${limit} ${noun}. Upgrade to add more.`,
  );
}
export const createLimits = (options) => new Limits(options);
