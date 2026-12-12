import { clientIpFromHeaders } from '@/lib/utils/rate-limit-keys'

/**
 * Minimal in-memory failure-count rate limiter (fixed window per key).
 * Used by app/api/mcp to blunt token brute-forcing: after `max` failed
 * authentications from one client within `windowMs`, further requests are
 * refused until the window rolls over. Pure and clock-injectable for tests.
 *
 * Scope note: state is per process, which is what a single Railway instance
 * runs. Good enough as a brake; not a substitute for edge rate limiting.
 */

export interface RateLimiterOptions {
  windowMs: number
  max: number
  /** Hard cap on tracked keys; expired windows are pruned, then the oldest evicted. */
  maxKeys?: number
}

export interface RateLimitDecision {
  blocked: boolean
  /** Failures recorded in the current window (after this check). */
  failures: number
  /** When the current window ends (ms since epoch), or null if no window is open. */
  resetAt: number | null
}

interface WindowState {
  count: number
  windowStart: number
}

export interface RateLimiter {
  /** Is `key` currently blocked? Never mutates state. */
  isBlocked(key: string, now?: number): RateLimitDecision
  /** Record a failed attempt for `key`; returns the resulting decision. */
  recordFailure(key: string, now?: number): RateLimitDecision
  /**
   * Forget `key`. Not called on successful authentication: a client could
   * otherwise interleave valid requests to reset its failure count.
   */
  clear(key: string): void
  /** Drop expired windows to keep memory bounded. */
  prune(now?: number): void
  /** Number of tracked keys (for tests / diagnostics). */
  size(): number
}

const DEFAULT_MAX_KEYS = 10_000

export function createRateLimiter({ windowMs, max, maxKeys = DEFAULT_MAX_KEYS }: RateLimiterOptions): RateLimiter {
  if (windowMs <= 0 || max <= 0 || maxKeys <= 0) throw new Error('windowMs, max and maxKeys must be positive')
  const state = new Map<string, WindowState>()

  const prune = (now: number) => {
    for (const [key, s] of state) {
      if (now - s.windowStart >= windowMs) state.delete(key)
    }
  }

  /** Make room for one new key: sweep expired windows, then evict the oldest. */
  const makeRoom = (now: number) => {
    if (state.size < maxKeys) return
    prune(now)
    while (state.size >= maxKeys) {
      const oldest = state.keys().next().value
      if (oldest === undefined) break
      state.delete(oldest)
    }
  }

  const live = (key: string, now: number): WindowState | null => {
    const s = state.get(key)
    if (!s) return null
    if (now - s.windowStart >= windowMs) {
      state.delete(key)
      return null
    }
    return s
  }

  const decision = (s: WindowState | null): RateLimitDecision => ({
    blocked: !!s && s.count >= max,
    failures: s?.count ?? 0,
    resetAt: s ? s.windowStart + windowMs : null,
  })

  return {
    isBlocked(key, now = Date.now()) {
      return decision(live(key, now))
    },
    recordFailure(key, now = Date.now()) {
      let s = live(key, now)
      if (!s) {
        makeRoom(now)
        s = { count: 0, windowStart: now }
        state.set(key, s)
      }
      s.count += 1
      return decision(s)
    },
    clear(key) {
      state.delete(key)
    },
    prune(now = Date.now()) {
      prune(now)
    },
    size() {
      return state.size
    },
  }
}

/**
 * Best-effort client address for rate-limit keys: the right-most
 * X-Forwarded-For hop (appended by Railway's edge proxy), then X-Real-IP.
 */
export function clientKeyFromRequest(req: Request): string {
  return clientIpFromHeaders(req.headers)
}
