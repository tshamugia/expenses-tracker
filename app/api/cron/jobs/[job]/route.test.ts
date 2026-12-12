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
import { GET } from './route'

const request = (authorization?: string) =>
  ({ headers: new Headers(authorization ? { authorization } : {}) }) as unknown as NextRequest
const ctx = (job: string) => ({ params: Promise.resolve({ job }) })

beforeEach(() => {
  vi.clearAllMocks()
  fakeLedger.reset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.generate.mockResolvedValue(2)
  mocks.accrue.mockResolvedValue(0)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('cron: single job endpoint', () => {
  it('runs only the named job, once per period', async () => {
    const first = await GET(request(), ctx('plan-generation'))
    const second = await GET(request(), ctx('plan-generation'))

    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ success: true, job: 'plan-generation', status: 'ok', count: 2 })
    expect(await second.json()).toMatchObject({ success: true, status: 'skipped' })
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.accrue).not.toHaveBeenCalled()
    expect(mocks.payments).not.toHaveBeenCalled()
  })

  it('404s on an unknown job and lists the known ones', async () => {
    const res = await GET(request(), ctx('drop-tables'))

    expect(res.status).toBe(404)
    expect((await res.json()).jobs).toContain('plan-generation')
  })

  it('answers 500 when the job fails', async () => {
    mocks.accrue.mockRejectedValue(new Error('boom'))

    const res = await GET(request(), ctx('income-accrual'))

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ success: false, status: 'failed', errors: ['boom'] })
  })

  it('requires the cron secret in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('CRON_SECRET', 's3cret')

    expect((await GET(request(), ctx('plan-generation'))).status).toBe(401)
    expect((await GET(request('Bearer s3cret'), ctx('plan-generation'))).status).toBe(200)
  })
})
