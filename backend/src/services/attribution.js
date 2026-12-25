/**
 * Where a signup came from: the campaign tags the marketing site puts on the /register link.
 * The values come from a URL anyone can edit, so keep only known keys as short plain text.
 */
const KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'landing_page',
  'cta_placement',
  'cta_plan',
];

/** The clean tags, or null when there are none. Never throws: a bad tag must not block a signup. */
export function cleanAttribution(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const key of KEYS) {
    if (typeof input[key] !== 'string') continue;
    const value = input[key].replace(/\p{Cc}/gu, '').trim().slice(0, 200);
    if (!value) continue;
    // A page on our site only: no full URLs, and no file paths such as /C:/Users/...
    if (key === 'landing_page' && !/^\/(?!\/|[A-Za-z]:)/.test(value)) continue;
    out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}
