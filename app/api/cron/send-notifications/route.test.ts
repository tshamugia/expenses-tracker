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
  recurring: vi.fn(),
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
  sendMonthCloseReminders: mocks.reminders,
}))

import { GET } from './route'

const request = {} as NextRequest // NODE_ENV is 'test': no auth header needed

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  mocks.accrue.mockResolvedValue(0)
  mocks.payments.mockResolvedValue({ success: true, sentCount: 0, errors: [] })
  mocks.debts.mockResolvedValue({ success: true, sentCount: 0, errors: [] })
  mocks.reserve.mockResolvedValue(0)
  mocks.autoClose.mockResolvedValue(0)
  mocks.generate.mockResolvedValue(0)
  mocks.reminders.mockResolvedValue(0)
  mocks.recurring.mockResolvedValue(0)
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('cron: month auto-close catch-up', () => {
  it('auto-closes elapsed months on any day, not only the 1st', async () => {
    vi.setSystemTime(new Date(2026, 11, 3, 9, 0)) // missed the 1st
    mocks.autoClose.mockResolvedValue(2)

    const body = await (await GET(request)).json()

    expect(mocks.autoClose).toHaveBeenCalledTimes(1)
    expect(body.monthsAutoClosed).toBe(2)
    // the once-a-month jobs still wait for the 1st
    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.reserve).not.toHaveBeenCalled()
  })

  it('on the 1st, closes the elapsed month before generating the new plan', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0))

    await GET(request)

    expect(mocks.autoClose).toHaveBeenCalledTimes(1)
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.autoClose.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.generate.mock.invocationCallOrder[0]
    )
  })
})

describe('cron: recurring payments', () => {
  it('fills recurring bills before sending payment reminders', async () => {
    vi.setSystemTime(new Date(2026, 11, 12, 9, 0))
    mocks.recurring.mockResolvedValue(3)

    const body = await (await GET(request)).json()

    expect(mocks.recurring).toHaveBeenCalledTimes(1)
    expect(body.recurringPaymentsCreated).toBe(3)
    expect(mocks.recurring.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.payments.mock.invocationCallOrder[0]
    )
  })

  it('still sends reminders when filling recurring bills fails', async () => {
    vi.setSystemTime(new Date(2026, 11, 12, 9, 0))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.recurring.mockRejectedValue(new Error('db down'))

    const res = await GET(request)

    expect(res.status).toBe(200)
    expect(mocks.payments).toHaveBeenCalledTimes(1)
  })
})
