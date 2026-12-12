/**
 * Guard for `callbackUrl`-style parameters: only same-origin absolute paths
 * are honoured, so a crafted link can never bounce a user to another site.
 */

const PROBE_ORIGIN = 'http://x'

/** Control characters (incl. tab, CR, LF, DEL) or a backslash. */
const UNSAFE_CHARS = /[\u0000-\u001f\u007f\\]/

export function safeInternalPath(candidate: string | null | undefined, fallback = '/dashboard'): string {
  if (!candidate) return fallback
  // Must be a root-relative path: "/x" but not "//evil.com" or "http://…".
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return fallback

  // Browsers strip tabs/newlines and treat "\" like "/" while parsing URLs, so
  // "/\t/evil.com" or "/\\evil.com" would become "//evil.com". Reject those
  // characters in the raw value and once percent-decoded ("/%09/evil.com").
  let decoded: string
  try {
    decoded = decodeURIComponent(candidate)
  } catch {
    return fallback
  }
  if (UNSAFE_CHARS.test(candidate) || UNSAFE_CHARS.test(decoded)) return fallback
  if (decoded.startsWith('//')) return fallback

  // Final check: resolving against a dummy origin must stay on that origin.
  try {
    if (new URL(candidate, PROBE_ORIGIN).origin !== PROBE_ORIGIN) return fallback
    if (new URL(decoded, PROBE_ORIGIN).origin !== PROBE_ORIGIN) return fallback
  } catch {
    return fallback
  }
  return candidate
}
