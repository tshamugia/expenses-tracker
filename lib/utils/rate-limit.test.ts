import { describe, expect, it, vi } from 'vitest'

const { mockHeaders } = vi.hoisted(() => ({ mockHeaders: vi.fn() }))
vi.mock('next/headers', () => ({ headers: mockHeaders }))

import { checkRateLimit, createFixedWindowLimiter, getClientIp } from './rate-limit'

describe('createFixedWindowLimiter', () => {
  it('allows up to the limit inside a window, then refuses with retryAfter', () => {
    const rl = createFixedWindowLimiter()
    expect(rl.check('k', 2, 1000, 0)).toEqual({ allowed: true, remaining: 1, retryAfter: 0 })
    expect(rl.check('k', 2, 1000, 100)).toEqual({ allowed: true, remaining: 0, retryAfter: 0 })
    expect(rl.check('k', 2, 1000, 200)).toEqual({ allowed: false, remaining: 0, retryAfter: 1 })
  })

  it('opens a fresh window once the old one expired', () => {
    const rl = createFixedWindowLimiter()
    rl.check('k', 1, 1000, 0)
    expect(rl.check('k', 1, 1000, 500).allowed).toBe(false)
    expect(rl.check('k', 1, 1000, 1000).allowed).toBe(true)
  })

  it('sweeps expired windows periodically so the map does not grow forever', () => {
    const rl = createFixedWindowLimiter({ sweepIntervalMs: 60_000 })
    for (let i = 0; i < 100; i++) rl.check(`k${i}`, 5, 1000, i)
    expect(rl.size()).toBe(100)
    // Next new window after the sweep interval drops every expired entry.
    rl.check('fresh', 5, 1000, 60_000)
    expect(rl.size()).toBe(1)
  })

  it('enforces a hard cap by evicting the oldest windows', () => {
    const rl = createFixedWindowLimiter({ maxEntries: 3, sweepIntervalMs: Number.POSITIVE_INFINITY })
    for (const k of ['a', 'b', 'c', 'd']) rl.check(k, 1, 10_000, 0)
    expect(rl.size()).toBe(3)
    // 'a' was evicted, so it starts a fresh window; 'd' is still limited.
    expect(rl.check('d', 1, 10_000, 1).allowed).toBe(false)
    expect(rl.check('a', 1, 10_000, 1).allowed).toBe(true)
  })
})

describe('checkRateLimit', () => {
  it('uses a shared process-wide limiter', () => {
    const key = `shared-${Math.random()}`
    expect(checkRateLimit(key, 1, 60_000).allowed).toBe(true)
    expect(checkRateLimit(key, 1, 60_000).allowed).toBe(false)
  })
})

describe('getClientIp', () => {
  it('uses the right-most X-Forwarded-For hop', async () => {
    mockHeaders.mockResolvedValue(new Headers({ 'x-forwarded-for': '6.6.6.6, 203.0.113.5' }))
    expect(await getClientIp()).toBe('203.0.113.5')
  })

  it('falls back to X-Real-IP, then "unknown"', async () => {
    mockHeaders.mockResolvedValue(new Headers({ 'x-real-ip': '9.9.9.9' }))
    expect(await getClientIp()).toBe('9.9.9.9')
    mockHeaders.mockResolvedValue(new Headers())
    expect(await getClientIp()).toBe('unknown')
  })
})
