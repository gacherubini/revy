// The PR link on GitHub, built only from the repository and number stored on the request (never from URL in model
// or PR text). Strict owner/repo repository, positive integer number; otherwise null and the link does not appear.
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;

export function linkDaPR(slug, numero) {
  if (typeof slug !== 'string' || !SLUG.test(slug)) return null;
  if (!Number.isSafeInteger(numero) || numero < 1) return null;
  return `https://github.com/${slug}/pull/${numero}`;
}
