/**
 * Pure helpers for building rate-limit keys. No Next.js imports, so they can
 * be used from Server Actions, Route Handlers and the Auth.js `authorize()`
 * callback alike.
 */

/**
 * Client address from proxy headers.
 *
 * The app runs behind exactly one trusted reverse proxy (Railway's edge),
 * which appends the address it saw to `X-Forwarded-For`. Everything to the
 * left of that value was sent by the client and can be forged, so only the
 * right-most entry is trusted. Falls back to `X-Real-IP`, then 'unknown'.
 */
export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const hops = forwarded
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean)
    const last = hops[hops.length - 1]
    if (last) return last
  }
  const realIp = headers.get('x-real-ip')?.trim()
  return realIp || 'unknown'
}

/** Canonical form of an email inside a rate-limit key ("A@x.com " → "a@x.com"). */
export function normalizeEmailKey(email: string): string {
  return email.trim().toLowerCase()
}
