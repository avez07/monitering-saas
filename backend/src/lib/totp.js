import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Time-based one-time codes (RFC 6238, SHA-1, 6 digits, 30 s): what authenticator apps use. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

export function newTotpSecret() {
  let bits = '';
  for (const byte of randomBytes(20)) bits += byte.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g).map((b) => ALPHABET[parseInt(b, 2)]).join('');
}
function decode(secret) {
  let bits = '';
  for (const char of secret) bits += ALPHABET.indexOf(char).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}
export function totpCode(secret, step = Math.floor(Date.now() / 1000 / STEP_SECONDS)) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The time step the code belongs to (one step of clock drift either way), or null when it is wrong. */
export function verifyTotp(secret, code, now = Date.now()) {
  if (!/^\d{6}$/.test(code ?? '')) return null;
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  for (const step of [current, current - 1, current + 1])
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  return null;
}
export const totpUri = (secret, email) =>
  `otpauth://totp/${encodeURIComponent(`YuktiOps:${email}`)}?secret=${secret}&issuer=YuktiOps`;
