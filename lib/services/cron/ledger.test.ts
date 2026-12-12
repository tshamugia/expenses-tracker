import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db/prisma', async () => ({
  default: (await import('./__fixtures__/fake-ledger')).fakePrisma,
}))

import { fakeLedger } from './__fixtures__/fake-ledger'
import { claimPeriod, dayPeriod, monthPeriod, runOncePerPeriod, STALE_CLAIM_MS } from './ledger'

const NOW = new Date(2026, 11, 3, 9, 0)
const opts = { countOf: (n: number) => n }

beforeEach(() => {
  fakeLedger.reset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('periods', () => {
  it('formats month and day keys in server time', () => {
    expect(monthPeriod(new Date(2026, 0, 5))).toBe('2026-01')
    expect(dayPeriod(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(dayPeriod(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31')
  })
})

describe('claimPeriod', () => {
  it('claims a free period once', async () => {
    expect(await claimPeriod('job', '2026-12', NOW)).toBe(true)
    expect(await claimPeriod('job', '2026-12', NOW)).toBe(false)
  })

  it('keeps periods and jobs apart', async () => {
    await claimPeriod('job', '2026-12', NOW)
    expect(await claimPeriod('job', '2027-01', NOW)).toBe(true)
    expect(await claimPeriod('other', '2026-12', NOW)).toBe(true)
  })

  it('takes over an unfinished claim once it is stale', async () => {
    await claimPeriod('job', '2026-12', NOW)
    const later = new Date(NOW.getTime() + STALE_CLAIM_MS + 1)

    expect(await claimPeriod('job', '2026-12', new Date(NOW.getTime() + 1000))).toBe(false)
    expect(await claimPeriod('job', '2026-12', later)).toBe(true)
    // and the takeover itself is a fresh claim
    expect(await claimPeriod('job', '2026-12', new Date(later.getTime() + 1000))).toBe(false)
  })

  it('never takes over a finished period', async () => {
    await runOncePerPeriod('job', '2026-12', NOW, async () => 1, opts)
    const muchLater = new Date(NOW.getTime() + 10 * STALE_CLAIM_MS)

    expect(await claimPeriod('job', '2026-12', muchLater)).toBe(false)
  })
})

describe('runOncePerPeriod', () => {
  it('runs once and records the count', async () => {
    const fn = vi.fn().mockResolvedValue(4)

    expect(await runOncePerPeriod('job', '2026-12', NOW, fn, opts)).toEqual({ ran: true, value: 4 })
    expect(await runOncePerPeriod('job', '2026-12', NOW, fn, opts)).toEqual({ ran: false })
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fakeLedger.rows.get('job|2026-12')).toMatchObject({ count: 4, finishedAt: expect.any(Date) })
  })

  it('releases the claim when the job throws, so the next call retries', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce(2)

    await expect(runOncePerPeriod('job', '2026-12', NOW, fn, opts)).rejects.toThrow('db down')
    expect(fakeLedger.rows.size).toBe(0)

    expect(await runOncePerPeriod('job', '2026-12', NOW, fn, opts)).toEqual({ ran: true, value: 2 })
  })

  it('releases the claim when the job reports a failure', async () => {
    const fn = vi.fn().mockResolvedValue(0)

    const res = await runOncePerPeriod('job', '2026-12', NOW, fn, { ...opts, failed: () => true })

    expect(res).toEqual({ ran: true, value: 0 })
    expect(fakeLedger.rows.size).toBe(0)
  })
})
