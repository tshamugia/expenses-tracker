import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockContext } = vi.hoisted(() => ({
  mockContext: vi.fn(),
  mockPrisma: {
    monthlyPlan: { findFirst: vi.fn(), update: vi.fn() },
    planAllocation: { update: vi.fn() },
    monthClose: { create: vi.fn() },
    transaction: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    goalContribution: { findMany: vi.fn() },
    debtScheduleItem: { findMany: vi.fn() },
    debt: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({
  getCurrencyContext: mockContext,
}))

import { closePlanForUser } from './plan-close'

const USER_ID = 'user-1'

function emptyLedger() {
  mockPrisma.transaction.findMany.mockResolvedValue([])
  mockPrisma.category.findMany.mockResolvedValue([])
  mockPrisma.goalContribution.findMany.mockResolvedValue([])
  mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
  mockPrisma.debt.findMany.mockResolvedValue([])
}

function makePlan(overrides = {}) {
  return {
    id: 'plan-1',
    userId: USER_ID,
    status: 'CONFIRMED',
    month: '2026-08',
    forecastIncome: 4000,
    forecastStable: 4000,
    forecastVariable: 0,
    actualIncome: null,
    safeToSpend: 2000,
    currency: 'GEL',
    confirmedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    close: null,
    allocations: [
      { id: 'd', kind: 'DEBT', refId: 'debt-1', label: 'Loan', planned: 500, actual: null },
      { id: 'r', kind: 'RESERVE', refId: 'goal-res', label: 'Reserve', planned: 300, actual: null },
      { id: 'free', kind: 'FREE', refId: null, label: 'Free', planned: 2000, actual: null },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockContext.mockResolvedValue({ defaultCurrency: 'GEL', usdRate: null, eurRate: null })
  emptyLedger()
  mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
    fn(mockPrisma)
  )
})

describe('closePlanForUser', () => {
  it('aggregates actuals into an honest verdict + achievement and persists CLOSED', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(makePlan())
    // debt principal 180 cleared, reserve +300 (meets its 300 requirement)
    mockPrisma.debtScheduleItem.findMany.mockResolvedValue([
      { debtId: 'debt-1', principalPart: 180, payment: 500, paidAmount: 500, transactionId: 'tx-1', debt: { currency: 'GEL' } },
    ])
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { goalId: 'goal-res', amount: 300, transactionId: 'tx-2', goal: { isEmergencyFund: true, currency: 'GEL' } },
    ])

    const result = await closePlanForUser(USER_ID, 'plan-1')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // netChange = 180 (debt) + 300 (reserve) − 0 = 480 → FORWARD
    expect(result.data.verdict.kind).toBe('FORWARD')
    expect(result.data.verdict.netChange).toBe(480)
    // required set-aside = reserve 300; actual = 300 → achieved
    expect(result.data.requiredSetAside).toBe(300)
    expect(result.data.actualSetAside).toBe(300)
    expect(result.data.achieved).toBe(true)

    const closeArg = mockPrisma.monthClose.create.mock.calls[0][0]
    expect(closeArg.data.verdict).toBe('FORWARD')
    expect(closeArg.data.debtPrincipalDelta).toBe(180)
    expect(closeArg.data.reserveDelta).toBe(300)
    expect(closeArg.data.achieved).toBe(true)

    const statusUpd = mockPrisma.monthlyPlan.update.mock.calls.find(
      (c) => c[0].data.status === 'CLOSED'
    )
    expect(statusUpd).toBeTruthy()
  })

  it('persists actualIncome converted to the default currency ($2,000 + 500₾ → 5,900₾)', async () => {
    mockContext.mockResolvedValue({
      defaultCurrency: 'GEL',
      usdRate: { rate: 2.7 },
      eurRate: { rate: 3 },
    })
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(makePlan())
    mockPrisma.transaction.findMany.mockImplementation(
      async (args?: { where?: { type?: string } }) =>
        args?.where?.type === 'INCOME'
          ? [
              { amount: 2000, currency: 'USD' },
              { amount: 500, currency: 'GEL' },
            ]
          : []
    )

    const result = await closePlanForUser(USER_ID, 'plan-1')

    expect(result.ok).toBe(true)
    const statusUpd = mockPrisma.monthlyPlan.update.mock.calls.find(
      (c) => c[0].data.status === 'CLOSED'
    )
    // Raw _sum would have persisted 2500
    expect(statusUpd?.[0].data.actualIncome).toBe(5900)
  })

  it('rejects a missing plan', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(null)
    const result = await closePlanForUser(USER_ID, 'nope')
    expect(result).toEqual({ ok: false, error: 'Plan not found or access denied', code: 'planNotFound' })
    expect(mockPrisma.monthClose.create).not.toHaveBeenCalled()
  })

  it('rejects an already-closed month', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(
      makePlan({ status: 'CLOSED', close: { id: 'c1' } })
    )
    const result = await closePlanForUser(USER_ID, 'plan-1')
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/already closed/i)
    expect(mockPrisma.monthClose.create).not.toHaveBeenCalled()
  })

  it('marks not-achieved when contributions fall short of the required set-aside', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(makePlan())
    // Only 100 of the required 300 reserve set aside
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { goalId: 'goal-res', amount: 100, transactionId: 'tx-2', goal: { isEmergencyFund: true, currency: 'GEL' } },
    ])

    const result = await closePlanForUser(USER_ID, 'plan-1')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.requiredSetAside).toBe(300)
    expect(result.data.actualSetAside).toBe(100)
    expect(result.data.achieved).toBe(false)
  })

  it('keeps a goal/reserve withdrawal out of the recorded actual income (issue #20)', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(makePlan())
    // INCOME ledger this month: salary 4000 + a 300 reserve withdrawal that
    // goal-service mirrors into the ledger as INCOME (tx-wd)
    const incomeLedger = [
      { id: 'tx-salary', amount: 4000 },
      { id: 'tx-wd', amount: 300 },
    ]
    mockPrisma.transaction.findMany.mockImplementation(
      async ({ where }: { where: { type?: string; id?: { notIn: string[] } } }) => {
        if (where.type !== 'INCOME') return []
        const excluded = new Set(where.id?.notIn ?? [])
        return incomeLedger
          .filter((t) => !excluded.has(t.id))
          .map((t) => ({ amount: t.amount, currency: 'GEL' }))
      }
    )
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { goalId: 'goal-res', amount: -300, transactionId: 'tx-wd', goal: { isEmergencyFund: true, currency: 'GEL' } },
    ])

    const result = await closePlanForUser(USER_ID, 'plan-1')

    expect(result.ok).toBe(true)
    const statusUpd = mockPrisma.monthlyPlan.update.mock.calls.find(
      (c) => c[0].data.status === 'CLOSED'
    )
    // 4000 salary only — the withdrawal is the user's own savings, not income
    expect(statusUpd?.[0].data.actualIncome).toBe(4000)
  })
})

describe('closePlanForUser — close window', () => {
  // December 2026 has 31 days → the close window opens on 28 Dec
  it('refuses to close a month before its last days, without writing', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(makePlan({ month: '2026-12' }))

    const result = await closePlanForUser(USER_ID, 'plan-1', { conclusions: [] }, new Date(2026, 11, 2))

    expect(result).toEqual({
      ok: false,
      error: 'This month can be closed from 2026-12-28',
      code: 'monthClosableFrom',
      values: { date: '2026-12-28' },
    })
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    expect(mockPrisma.monthClose.create).not.toHaveBeenCalled()
    expect(mockPrisma.monthlyPlan.update).not.toHaveBeenCalled()
  })

  it('allows the close ritual inside the window (when the reminder fires)', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(makePlan({ month: '2026-12' }))
    const result = await closePlanForUser(USER_ID, 'plan-1', { conclusions: [] }, new Date(2026, 11, 28))
    expect(result.ok).toBe(true)
    expect(mockPrisma.monthClose.create).toHaveBeenCalledTimes(1)
  })

  it('closes an elapsed month (cron auto-close), including a reopened DRAFT plan', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(makePlan({ month: '2026-12', status: 'DRAFT' }))
    const result = await closePlanForUser(USER_ID, 'plan-1', { conclusions: [] }, new Date(2027, 0, 3))
    expect(result.ok).toBe(true)
    expect(mockPrisma.monthlyPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'CLOSED' }) })
    )
  })
})
