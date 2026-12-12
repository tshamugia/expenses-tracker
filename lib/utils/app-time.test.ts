import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endOfMonth, startOfMonth } from 'date-fns'

vi.mock('@/lib/db/prisma', () => ({ default: {} }))

import {
  applyAppTimeZone,
  DEFAULT_APP_TIME_ZONE,
  isValidTimeZone,
  resolveAppTimeZone,
} from './app-time'
import { monthStartOf, toMonthKey } from '@/lib/services/plan-input'
import { register } from '@/instrumentation'

// Tests change the process clock; put it back so other files are unaffected.
const originalTZ = process.env.TZ
const originalRuntime = process.env.NEXT_RUNTIME
function restoreEnv() {
  if (originalTZ === undefined) delete process.env.TZ
  else process.env.TZ = originalTZ
  if (originalRuntime === undefined) delete process.env.NEXT_RUNTIME
  else process.env.NEXT_RUNTIME = originalRuntime
}

beforeEach(() => {
  process.env.TZ = 'UTC' // the Railway host clock
})
afterEach(() => {
  restoreEnv()
  vi.restoreAllMocks()
})

describe('resolveAppTimeZone', () => {
  it('defaults to Asia/Tbilisi when APP_TIME_ZONE is unset or blank', () => {
    expect(DEFAULT_APP_TIME_ZONE).toBe('Asia/Tbilisi')
    expect(resolveAppTimeZone({})).toBe('Asia/Tbilisi')
    expect(resolveAppTimeZone({ APP_TIME_ZONE: '  ' })).toBe('Asia/Tbilisi')
  })

  it('uses a valid APP_TIME_ZONE', () => {
    expect(resolveAppTimeZone({ APP_TIME_ZONE: 'Europe/Berlin' })).toBe('Europe/Berlin')
  })

  it('falls back to the default (with a warning) on an invalid zone', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(resolveAppTimeZone({ APP_TIME_ZONE: 'Mars/Olympus' })).toBe('Asia/Tbilisi')
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe('isValidTimeZone', () => {
  it('accepts IANA names and rejects junk', () => {
    expect(isValidTimeZone('Asia/Tbilisi')).toBe(true)
    expect(isValidTimeZone('not a zone')).toBe(false)
  })
})

describe('applyAppTimeZone — month boundaries follow Tbilisi, not the UTC host', () => {
  // 2026-12-01 01:30 in Tbilisi (UTC+4) is still 2026-11-30 21:30 UTC
  const earlyOnTheFirst = new Date('2026-11-30T21:30:00Z')

  it('on a UTC clock the early hours of the 1st land in the previous month (the bug)', () => {
    expect(toMonthKey(earlyOnTheFirst)).toBe('2026-11')
  })

  it('after applying the app zone they land in the new month', () => {
    expect(applyAppTimeZone({})).toBe('Asia/Tbilisi')
    expect(process.env.TZ).toBe('Asia/Tbilisi')

    expect(toMonthKey(earlyOnTheFirst)).toBe('2026-12')
    expect(earlyOnTheFirst.getDate()).toBe(1)
    expect(monthStartOf('2026-12').toISOString()).toBe('2026-11-30T20:00:00.000Z')
    expect(startOfMonth(earlyOnTheFirst).toISOString()).toBe('2026-11-30T20:00:00.000Z')
    expect(endOfMonth(earlyOnTheFirst).toISOString()).toBe('2026-12-31T19:59:59.999Z')
  })

  it('keeps date-only values stored as UTC midnight on their calendar day', () => {
    applyAppTimeZone({})
    const dec1 = new Date('2026-12-01') // how form dates are stored
    const nov30 = new Date('2026-11-30')
    const start = monthStartOf('2026-12')
    expect(dec1 >= start && dec1 <= endOfMonth(start)).toBe(true)
    expect(nov30 < start).toBe(true)
    expect(toMonthKey(new Date('2026-12-31'))).toBe('2026-12')
  })

  it('honours APP_TIME_ZONE', () => {
    applyAppTimeZone({ APP_TIME_ZONE: 'America/New_York' })
    expect(toMonthKey(earlyOnTheFirst)).toBe('2026-11') // 16:30 on Nov 30 in New York
  })
})

describe('instrumentation register()', () => {
  it('applies the app time zone on the Node.js runtime', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    process.env.NEXT_RUNTIME = 'nodejs'
    delete process.env.APP_TIME_ZONE
    await register()
    expect(process.env.TZ).toBe('Asia/Tbilisi')
  })

  it('leaves the clock alone on the edge runtime', async () => {
    process.env.NEXT_RUNTIME = 'edge'
    await register()
    expect(process.env.TZ).toBe('UTC')
  })
})
