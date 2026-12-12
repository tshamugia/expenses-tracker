/**
 * Authorization for the cron endpoints: `Authorization: Bearer <CRON_SECRET>`.
 * Enforced in production; open in development/test so jobs can be run locally.
 * In production a missing CRON_SECRET locks the endpoints (fail closed).
 */

import { timingSafeEqual } from 'node:crypto'

export function isAuthorizedCronRequest(request: Pick<Request, 'headers'>): boolean {
  if (process.env.NODE_ENV !== 'production') return true

  const secret = process.env.CRON_SECRET
  if (!secret) return false

  const header = request.headers.get('authorization') ?? ''
  // A bare secret (no "Bearer " prefix) is accepted too, as before the split
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : header
  const a = Buffer.from(token)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}
