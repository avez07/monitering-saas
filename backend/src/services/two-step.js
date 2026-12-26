import { randomBytes } from 'node:crypto';
import { assert } from '../lib/errors.js';
import { digest } from '../lib/crypto.js';
import { getRedis } from '../lib/redis.js';
import { newTotpSecret, totpUri, verifyTotp } from '../lib/totp.js';

/** Two-step sign-in: optional for everyone, compulsory for platform admins. */
const PENDING_SECONDS = 600;
const RECOVERY_CODES = 8;
const pendingKey = (userId) => `totp:pending:${userId}`;
const normalize = (code) => String(code ?? '').trim().toLowerCase().replace(/[\s-]/g, '');

/** A new secret, held aside until the user proves their app has it. */
export async function startTwoStep(user) {
  const secret = newTotpSecret();
  await getRedis().set(pendingKey(user.id), secret, 'EX', PENDING_SECONDS);
  return { secret, uri: totpUri(secret, user.email) };
}

/** Turn it on. Returns the recovery codes, which are shown once and stored only as hashes. */
export async function enableTwoStep(store, user, code) {
  const secret = await getRedis().get(pendingKey(user.id));
  assert(secret, 400, 'The setup took too long. Start again.');
  assert(verifyTotp(secret, normalize(code)) !== null, 400, 'That code is not right. Wait for the next one and try again.');
  const codes = Array.from({ length: RECOVERY_CODES }, () => randomBytes(5).toString('hex'));
  await store.update('user', user.id, { totpSecret: secret, totpRecovery: codes.map((c) => digest(c)) });
  await getRedis().del(pendingKey(user.id));
  return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
}

/** True when `code` is the current app code (usable once) or an unused recovery code (used up by this). */
export async function checkSecondStep(store, user, code) {
  const value = normalize(code);
  const step = verifyTotp(user.totpSecret, value);
  if (step !== null) return Boolean(await getRedis().set(`totp:${user.id}:${step}`, '1', 'EX', 120, 'NX'));
  const hash = digest(value);
  if (!user.totpRecovery?.includes(hash)) return false;
  // Conditional update, so two sign-ins at the same moment cannot both spend the code.
  const used = await store.client.user.updateMany({
    where: { id: user.id, totpRecovery: { has: hash } },
    data: { totpRecovery: user.totpRecovery.filter((h) => h !== hash) },
  });
  return used.count === 1;
}

export const disableTwoStep = (store, userId) =>
  store.update('user', userId, { totpSecret: null, totpRecovery: [] });
