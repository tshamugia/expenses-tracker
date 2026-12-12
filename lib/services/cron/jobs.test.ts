import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  accrue: vi.fn(),
  payments: vi.fn(),
  debts: vi.fn(),
  reserve: vi.fn(),
  autoClose: vi.fn(),
  generate: vi.fn(),
  closeReminders: vi.fn(),
  recurring: vi.fn(),
}))

vi.mock('@/lib/db/prisma', async () => ({
  default: (await import('./__fixtures__/fake-ledger')).fakePrisma,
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
  ensureRecurringPaymentsForAllUsers: mocks.recurring,
}))
vi.mock('@/lib/services/plan-cron', () => ({
  autoCloseElapsedMonths: mocks.autoClose,
  generateMonthlyPlansForAllUsers: mocks.generate,
  sendMonthCloseReminders: mocks.closeReminders,
}))

import { fakeLedger } from './__fixtures__/fake-ledger'
import { CRON_JOB_NAMES, runAllCronJobs, runCronJob } from './jobs'

const ok = (sentCount = 0) => ({ success: true, sentCount, errors: [] })

beforeEach(() => {
  vi.clearAllMocks()
  fakeLedger.reset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.accrue.mockResolvedValue(0)
  mocks.payments.mockResolvedValue(ok())
  mocks.debts.mockResolvedValue(ok())
  mocks.reserve.mockResolvedValue(0)
  mocks.autoClose.mockResolvedValue(0)
  mocks.generate.mockResolvedValue(0)
  mocks.closeReminders.mockResolvedValue(0)
  mocks.recurring.mockResolvedValue(0)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const statusOf = (results: Awaited<ReturnType<typeof runAllCronJobs>>, job: string) =>
  results.find((r) => r.job === job)?.status

describe('monthly jobs: catch-up', () => {
  it('runs a month missed on the 1st on the next call, exactly once', async () => {
    const dec3 = new Date(2026, 11, 3, 9, 0)
    mocks.generate.mockResolvedValue(5)

    const first = await runAllCronJobs(dec3)
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.generate).toHaveBeenCalledWith(dec3)
    expect(mocks.reserve).toHaveBeenCalledTimes(1)
    expect(first.find((r) => r.job === 'plan-generation')).toMatchObject({
      status: 'ok',
      period: '2026-12',
      count: 5,
    })

    // later the same day and on later days of the month: nothing more to do
    const second = await runAllCronJobs(new Date(2026, 11, 3, 15, 0))
    await runAllCronJobs(new Date(2026, 11, 20, 9, 0))
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.reserve).toHaveBeenCalledTimes(1)
    expect(statusOf(second, 'plan-generation')).toBe('skipped')
    expect(statusOf(second, 'reserve-recalc')).toBe('skipped')
  })

  it('runs again for the next month', async () => {
    await runAllCronJobs(new Date(2026, 11, 1, 9, 0))
    await runAllCronJobs(new Date(2027, 0, 1, 9, 0))

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(mocks.reserve).toHaveBeenCalledTimes(2)
  })

  it('retries a monthly job that threw on the next call', async () => {
    mocks.generate.mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce(3)

    const first = await runCronJob('plan-generation', new Date(2026, 11, 1, 9, 0))
    const second = await runCronJob('plan-generation', new Date(2026, 11, 1, 10, 0))
    const third = await runCronJob('plan-generation', new Date(2026, 11, 1, 11, 0))

    expect(first).toMatchObject({ status: 'failed', errors: ['db down'] })
    expect(second).toMatchObject({ status: 'ok', count: 3 })
    expect(third.status).toBe('skipped')
    expect(mocks.generate).toHaveBeenCalledTimes(2)
  })

  it('closes elapsed months before generating the new plan', async () => {
    await runAllCronJobs(new Date(2026, 11, 1, 9, 0))

    expect(mocks.autoClose.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.generate.mock.invocationCallOrder[0]
    )
  })
})

describe('daily jobs', () => {
  it('send reminders once per day however often the endpoint is called', async () => {
    await runAllCronJobs(new Date(2026, 11, 3, 9, 0))
    await runAllCronJobs(new Date(2026, 11, 3, 10, 0))
    expect(mocks.payments).toHaveBeenCalledTimes(1)
    expect(mocks.debts).toHaveBeenCalledTimes(1)
    expect(mocks.closeReminders).toHaveBeenCalledTimes(1)

    await runAllCronJobs(new Date(2026, 11, 4, 9, 0))
    expect(mocks.payments).toHaveBeenCalledTimes(2)
    expect(mocks.debts).toHaveBeenCalledTimes(2)
    expect(mocks.closeReminders).toHaveBeenCalledTimes(2)
  })

  it('retries the same day when the reminder job reports a failure', async () => {
    mocks.payments
      .mockResolvedValueOnce({ success: false, sentCount: 0, errors: ['db down'] })
      .mockResolvedValueOnce(ok(2))

    const first = await runCronJob('payment-reminders', new Date(2026, 11, 3, 9, 0))
    const second = await runCronJob('payment-reminders', new Date(2026, 11, 3, 10, 0))

    expect(first).toMatchObject({ status: 'failed', period: '2026-12-03', errors: ['db down'] })
    expect(second).toMatchObject({ status: 'ok', count: 2 })
  })

  it('keeps per-item errors without failing or re-running the day', async () => {
    mocks.payments.mockResolvedValue({ success: true, sentCount: 1, errors: ['one email bounced'] })

    const first = await runCronJob('payment-reminders', new Date(2026, 11, 3, 9, 0))
    const second = await runCronJob('payment-reminders', new Date(2026, 11, 3, 10, 0))

    expect(first).toMatchObject({ status: 'ok', count: 1, errors: ['one email bounced'] })
    expect(second.status).toBe('skipped')
  })
})

describe('every-call jobs', () => {
  it('run on every call (idempotent by their data)', async () => {
    await runAllCronJobs(new Date(2026, 11, 3, 9, 0))
    await runAllCronJobs(new Date(2026, 11, 3, 10, 0))

    expect(mocks.accrue).toHaveBeenCalledTimes(2)
    expect(mocks.autoClose).toHaveBeenCalledTimes(2)
  })
})

describe('runAllCronJobs', () => {
  it('runs every job, in order, and one failure does not stop the rest', async () => {
    mocks.accrue.mockRejectedValue(new Error('accrual broke'))

    const results = await runAllCronJobs(new Date(2026, 11, 1, 9, 0))

    expect(results.map((r) => r.job)).toEqual(CRON_JOB_NAMES)
    expect(results.map((r) => r.job)).toEqual([
      'income-accrual',
      'recurring-payments',
      'payment-reminders',
      'debt-reminders',
      'month-auto-close',
      'reserve-recalc',
      'plan-generation',
      'month-close-reminders',
    ])
    expect(statusOf(results, 'income-accrual')).toBe('failed')
    expect(results.filter((r) => r.status === 'ok')).toHaveLength(7)
  })
})

describe('recurring-payments job', () => {
  it('fills recurring bills on every call, before payment reminders', async () => {
    mocks.recurring.mockResolvedValue(3)

    const results = await runAllCronJobs(new Date(2026, 11, 5, 9, 0))
    await runAllCronJobs(new Date(2026, 11, 5, 10, 0))

    expect(results.find((r) => r.job === 'recurring-payments')?.count).toBe(3)
    expect(mocks.recurring).toHaveBeenCalledTimes(2)
    expect(mocks.recurring.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.payments.mock.invocationCallOrder[0]
    )
  })
})
