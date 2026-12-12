import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  accrue: vi.fn(),
  payments: vi.fn(),
  debts: vi.fn(),
  reserve: vi.fn(),
  autoClose: vi.fn(),
  generate: vi.fn(),
  reminders: vi.fn(),
}))

vi.mock('@/lib/db/prisma', async () => ({
  default: (await import('@/lib/services/cron/__fixtures__/fake-ledger')).fakePrisma,
}))
vi.mock('@/lib/services/income-accrual', () => ({
  accrueStableIncomeForAllUsers: mocks.accrue,
}))
vi.mock('@/lib/services/notification-service', () => ({
  sendUpcomingPaymentNotifications: mocks.payments,
  sendUpcomingDebtNotifications: mocks.debts,
}))
vi.mock('@/lib/services/reserve-target-service', () => ({
  recalcAllReserveTargets: mocks.reserve,
}))
vi.mock('@/lib/services/recurring-payments', () => ({
  ensureRecurringPaymentsForAllUsers: vi.fn().mockResolvedValue(0),
}))
vi.mock('@/lib/services/plan-cron', () => ({
  autoCloseElapsedMonths: mocks.autoClose,
  generateMonthlyPlansForAllUsers: mocks.generate,
  sendMonthCloseReminders: mocks.reminders,
}))

import { fakeLedger } from '@/lib/services/cron/__fixtures__/fake-ledger'
import { GET, POST } from './route'

const request = (authorization?: string) =>
  ({ headers: new Headers(authorization ? { authorization } : {}) }) as unknown as NextRequest

beforeEach(() => {
  vi.clearAllMocks()
  fakeLedger.reset()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.accrue.mockResolvedValue(0)
  mocks.payments.mockResolvedValue({ success: true, sentCount: 0, errors: [] })
  mocks.debts.mockResolvedValue({ success: true, sentCount: 0, errors: [] })
  mocks.reserve.mockResolvedValue(0)
  mocks.autoClose.mockResolvedValue(0)
  mocks.generate.mockResolvedValue(0)
  mocks.reminders.mockResolvedValue(0)
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('cron: month auto-close catch-up', () => {
  it('auto-closes elapsed months on any day, not only the 1st', async () => {
    vi.setSystemTime(new Date(2026, 11, 3, 9, 0)) // missed the 1st
    mocks.autoClose.mockResolvedValue(2)

    const body = await (await GET(request())).json()

    expect(mocks.autoClose).toHaveBeenCalledTimes(1)
    expect(body.monthsAutoClosed).toBe(2)
  })

  it('on the 1st, closes the elapsed month before generating the new plan', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0))

    await GET(request())

    expect(mocks.autoClose).toHaveBeenCalledTimes(1)
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.autoClose.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.generate.mock.invocationCallOrder[0]
    )
  })
})

describe('cron: monthly jobs catch up after a missed 1st', () => {
  it('generates plans and recomputes reserves on the first call of the month, once', async () => {
    vi.setSystemTime(new Date(2026, 11, 3, 9, 0))
    mocks.generate.mockResolvedValue(4)
    mocks.reserve.mockResolvedValue(2)

    const first = await (await GET(request())).json()
    vi.setSystemTime(new Date(2026, 11, 3, 10, 0))
    const second = await (await GET(request())).json()

    expect(first).toMatchObject({ plansGenerated: 4, reserveRecalcCount: 2 })
    expect(second).toMatchObject({ plansGenerated: 0, reserveRecalcCount: 0 })
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.reserve).toHaveBeenCalledTimes(1)
  })
})

describe('cron: response', () => {
  it('keeps the legacy summary fields and adds per-job results', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0))
    mocks.accrue.mockResolvedValue(3)
    mocks.payments.mockResolvedValue({ success: true, sentCount: 2, errors: [] })
    mocks.debts.mockResolvedValue({ success: true, sentCount: 1, errors: ['bounce'] })

    const res = await GET(request())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      accruedCount: 3,
      recurringPaymentsCreated: 0,
      sentCount: 3,
      errorCount: 1,
      errors: ['bounce'],
      monthsAutoClosed: 0,
      closeReminders: 0,
    })
    expect(body.jobs).toHaveLength(8)
    expect(typeof body.duration).toBe('number')
    expect(typeof body.timestamp).toBe('string')
  })

  it('answers 500 when a job fails, after still running the others', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0))
    mocks.payments.mockRejectedValue(new Error('smtp down'))

    const res = await GET(request())
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.success).toBe(false)
    expect(body.errors).toContain('smtp down')
    expect(mocks.generate).toHaveBeenCalledTimes(1)
  })

  it('accepts POST for manual triggers', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0))

    const res = await POST(request())

    expect(res.status).toBe(200)
  })
})

describe('cron: auth', () => {
  it('rejects a production call without the secret and runs nothing', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('CRON_SECRET', 's3cret')

    const res = await GET(request('Bearer nope'))

    expect(res.status).toBe(401)
    expect(mocks.accrue).not.toHaveBeenCalled()
  })

  it('runs a production call with the secret', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('CRON_SECRET', 's3cret')
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0))

    const res = await GET(request('Bearer s3cret'))

    expect(res.status).toBe(200)
    expect(mocks.accrue).toHaveBeenCalledTimes(1)
  })
})
