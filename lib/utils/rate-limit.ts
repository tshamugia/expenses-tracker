import { headers } from 'next/headers'
import { clientIpFromHeaders } from '@/lib/utils/rate-limit-keys'

/**
 * Simple in-memory fixed-window rate limiter.
 *
 * Limitation: state lives in process memory, so it resets on restart and is
 * NOT shared across multiple instances / serverless invocations. Adequate for
 * a single-container deploy; swap for Upstash Redis if scaling horizontally.
 */

interface RateLimitEntry {
  count: number
  resetAt: number
}

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  /** Seconds until the window resets (0 when allowed with room to spare). */
  retryAfter: number
}

export interface FixedWindowLimiterOptions {
  /** Hard cap on tracked keys; the oldest windows are evicted beyond it. */
  maxEntries?: number
  /** How often (ms) a full sweep of expired windows may run. */
  sweepIntervalMs?: number
}

export interface FixedWindowLimiter {
  check(key: string, limit: number, windowMs: number, now?: number): RateLimitResult
  /** Number of tracked keys (for tests / diagnostics). */
  size(): number
}

const DEFAULT_MAX_ENTRIES = 50_000
const DEFAULT_SWEEP_INTERVAL_MS = 60_000

export function createFixedWindowLimiter({
  maxEntries = DEFAULT_MAX_ENTRIES,
  sweepIntervalMs = DEFAULT_SWEEP_INTERVAL_MS,
}: FixedWindowLimiterOptions = {}): FixedWindowLimiter {
  const store = new Map<string, RateLimitEntry>()
  let lastSweep = Number.NEGATIVE_INFINITY

  /** Drop expired windows (at most once per interval), then enforce the cap. */
  const prune = (now: number) => {
    if (store.size > maxEntries || now - lastSweep >= sweepIntervalMs) {
      lastSweep = now
      for (const [key, entry] of store) {
        if (now >= entry.resetAt) store.delete(key)
      }
    }
    // Still over the cap: evict the oldest windows (Map keeps insertion order).
    while (store.size > maxEntries) {
      const oldest = store.keys().next().value
      if (oldest === undefined) break
      store.delete(oldest)
    }
  }

  return {
    check(key, limit, windowMs, now = Date.now()) {
      const entry = store.get(key)

      // No entry or window expired -> start a fresh window.
      if (!entry || now >= entry.resetAt) {
        // Re-insert so Map order reflects window age for eviction.
        store.delete(key)
        store.set(key, { count: 1, resetAt: now + windowMs })
        prune(now)
        return { allowed: true, remaining: limit - 1, retryAfter: 0 }
      }

      if (entry.count >= limit) {
        return {
          allowed: false,
          remaining: 0,
          retryAfter: Math.ceil((entry.resetAt - now) / 1000),
        }
      }

      entry.count += 1
      return {
        allowed: true,
        remaining: limit - entry.count,
        retryAfter: 0,
      }
    },
    size() {
      return store.size
    },
  }
}

const defaultLimiter = createFixedWindowLimiter()

/**
 * Check and record a hit against a fixed window for the given key.
 * Call once at the top of a sensitive action.
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): RateLimitResult {
  return defaultLimiter.check(key, limit, windowMs)
}

/**
 * Best-effort client IP from proxy headers (Next.js Server Action context).
 * Uses the right-most X-Forwarded-For hop (the one our proxy appended), then
 * X-Real-IP, then 'unknown' so rate limiting still degrades gracefully.
 */
export async function getClientIp(): Promise<string> {
  return clientIpFromHeaders(await headers())
}
