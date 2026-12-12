import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MonthActuals } from './month-actuals'
import type { CurrencyRate } from '@/lib/services/currency'
import type { CurrencyContext } from '@/lib/services/spend-status-service'
import type { SerializedAllocation, SerializedPlan } from '@/types/plan-types'

// month-actuals imports the prisma singleton at module load; mock it so the pure
// builders can be imported without a DB, and so gatherMonthActuals (the DB-backed
// aggregator) can be fed a fake ledger below. It is also exercised via the
// plan-actions / plan-close integration tests.
const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    transaction: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    goalContribution: { findMany: vi.fn() },
    debtScheduleItem: { findMany: vi.fn() },
    debt: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import {
  actualForAllocation,
  buildCloseLines,
  buildSetAside,
  computePlannedNetChange,
  gatherMonthActuals,
} from './month-actuals'

function emptyActuals(overrides: Partial<MonthActuals> = {}): MonthActuals {
  return {
    incomeTotal: 0,
    spendByCategory: new Map(),
    spendByExpense: new Map(),
    debtPaidByDebt: new Map(),
    debtPrincipalByDebt: new Map(),
    debtPrincipalPaidTotal: 0,
    contribByGoal: new Map(),
    reserveNet: 0,
    goalsNet: 0,
    newDebtPrincipal: 0,
    discretionarySpent: 0,
    categoryKind: new Map(),
    ...overrides,
  }
}

function alloc(partial: Partial<SerializedAllocation>): SerializedAllocation {
  return {
    id: partial.id ?? 'a',
    planId: 'plan-1',
    kind: partial.kind ?? 'FREE',
    refId: partial.refId ?? null,
    label: partial.label ?? 'x',
    planned: partial.planned ?? 0,
    actual: partial.actual ?? null,
  } as SerializedAllocation
}

describe('actualForAllocation', () => {
  const actuals = emptyActuals({
    debtPaidByDebt: new Map([['debt-1', 500]]),
    contribByGoal: new Map([['goal-1', 200]]),
    spendByCategory: new Map([['cat-1', 320], ['fixed-cat', 900]]),
    spendByExpense: new Map([['exp-1', 400]]),
    discretionarySpent: 275,
  })

  it('maps DEBT to the total paid on that debt', () => {
    expect(actualForAllocation(alloc({ kind: 'DEBT', refId: 'debt-1' }), actuals)).toBe(500)
  })
  it('maps GOAL / RESERVE to the goal contribution', () => {
    expect(actualForAllocation(alloc({ kind: 'GOAL', refId: 'goal-1' }), actuals)).toBe(200)
    expect(actualForAllocation(alloc({ kind: 'RESERVE', refId: 'goal-1' }), actuals)).toBe(200)
  })
  it('maps VARIABLE to category spend', () => {
    expect(actualForAllocation(alloc({ kind: 'VARIABLE', refId: 'cat-1' }), actuals)).toBe(320)
  })
  it('maps MANDATORY to category + recurring-expense spend combined', () => {
    expect(actualForAllocation(alloc({ kind: 'MANDATORY', refId: 'exp-1' }), actuals)).toBe(400)
    expect(actualForAllocation(alloc({ kind: 'MANDATORY', refId: 'fixed-cat' }), actuals)).toBe(900)
  })
  it('maps FREE to the discretionary spend', () => {
    expect(actualForAllocation(alloc({ kind: 'FREE', refId: null }), actuals)).toBe(275)
  })
  it('returns 0 for a ref that never moved money', () => {
    expect(actualForAllocation(alloc({ kind: 'DEBT', refId: 'missing' }), actuals)).toBe(0)
  })
})

describe('computePlannedNetChange', () => {
  it('sums only the debt/reserve/goal planned amounts (never MANDATORY/VARIABLE/FREE)', () => {
    const allocs = [
      alloc({ kind: 'MANDATORY', planned: 1000 }),
      alloc({ kind: 'DEBT', planned: 500 }),
      alloc({ kind: 'RESERVE', planned: 300 }),
      alloc({ kind: 'GOAL', planned: 200 }),
      alloc({ kind: 'VARIABLE', planned: 400 }),
      alloc({ kind: 'FREE', planned: 2000 }),
    ]
    expect(computePlannedNetChange(allocs)).toBe(1000) // 500 + 300 + 200
  })
})

describe('buildCloseLines', () => {
  it('pairs each allocation with its actual and signed delta %', () => {
    const allocs = [alloc({ kind: 'VARIABLE', refId: 'cat-1', label: 'Food', planned: 300 })]
    const actuals = emptyActuals({ spendByCategory: new Map([['cat-1', 360]]) })
    const [line] = buildCloseLines(allocs, actuals)
    expect(line).toMatchObject({ kind: 'VARIABLE', planned: 300, actual: 360, deltaPct: 20 })
  })
})

describe('buildSetAside', () => {
  const plan = { forecastIncome: 4000 } as SerializedPlan

  it('computes X, obligations, availability and per-goal achievement', () => {
    const allocs = [
      alloc({ kind: 'MANDATORY', planned: 1000 }),
      alloc({ kind: 'DEBT', planned: 500 }),
      alloc({ kind: 'RESERVE', refId: 'goal-res', label: 'Reserve', planned: 300 }),
      alloc({ kind: 'GOAL', refId: 'goal-lap', label: 'Laptop', planned: 500 }),
      alloc({ kind: 'FREE', planned: 1700 }),
    ]
    const actuals = emptyActuals({
      reserveNet: 300,
      goalsNet: 200,
      contribByGoal: new Map([['goal-res', 300], ['goal-lap', 200]]),
    })
    const result = buildSetAside(allocs, plan, actuals)

    expect(result.requiredSetAside).toBe(800) // 300 + 500
    expect(result.obligations).toBe(1500) // 1000 + 500
    expect(result.availableForGoals).toBe(2500) // 4000 − 1500
    expect(result.actualSetAside).toBe(500) // 300 + 200
    expect(result.achieved).toBe(false) // 500 < 800
    expect(result.feasible).toBe(true) // 800 ≤ 2500
    expect(result.shortfall).toBe(0)

    const reserveLine = result.lines.find((l) => l.refId === 'goal-res')
    const laptopLine = result.lines.find((l) => l.refId === 'goal-lap')
    expect(reserveLine).toMatchObject({ required: 300, saved: 300, achieved: true })
    expect(laptopLine).toMatchObject({ required: 500, saved: 200, achieved: false })
  })

  it('flags infeasible with a shortfall when X exceeds the money left after obligations', () => {
    const allocs = [
      alloc({ kind: 'MANDATORY', planned: 3500 }),
      alloc({ kind: 'GOAL', refId: 'g', label: 'Big', planned: 900 }),
      alloc({ kind: 'FREE', planned: 0 }),
    ]
    const result = buildSetAside(allocs, plan, emptyActuals())
    expect(result.availableForGoals).toBe(500) // 4000 − 3500
    expect(result.requiredSetAside).toBe(900)
    expect(result.feasible).toBe(false)
    expect(result.shortfall).toBe(400) // 900 − 500
  })
})

function rate(code: string, value: number): CurrencyRate {
  return {
    code,
    quantity: 1,
    rateFormated: String(value),
    diffFormated: '0',
    rate: value,
    name: code,
    diff: 0,
    date: '2026-09-01',
    validFromDate: '2026-09-01',
  }
}

describe('gatherMonthActuals — income currency conversion', () => {
  const monthStart = new Date(2026, 8, 1)
  const monthEnd = new Date(2026, 8, 30, 23, 59, 59)
  // 1 USD = 2.7 GEL, 1 EUR = 3 GEL
  const GEL_CTX: CurrencyContext = {
    defaultCurrency: 'GEL',
    usdRate: rate('USD', 2.7),
    eurRate: rate('EUR', 3),
  }

  type TxArgs = { where: { type: string } }
  function ledger(income: { amount: number; currency: string }[]) {
    mockPrisma.transaction.findMany.mockImplementation(async (args: TxArgs) =>
      args.where.type === 'INCOME' ? income : []
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockPrisma.transaction.findMany.mockResolvedValue([])
    mockPrisma.category.findMany.mockResolvedValue([])
    mockPrisma.goalContribution.findMany.mockResolvedValue([])
    mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
    mockPrisma.debt.findMany.mockResolvedValue([])
  })

  it('converts each income to the default currency before summing ($2,000 + 500₾ ≠ 2,500₾)', async () => {
    ledger([
      { amount: 2000, currency: 'USD' },
      { amount: 500, currency: 'GEL' },
    ])
    const actuals = await gatherMonthActuals('user-1', monthStart, monthEnd, GEL_CTX)
    // 2000 × 2.7 + 500 = 5900₾ (the raw _sum would have said 2500)
    expect(actuals.incomeTotal).toBe(5900)
  })

  it('converts into a non-GEL default currency too', async () => {
    ledger([
      { amount: 1000, currency: 'USD' },
      { amount: 540, currency: 'GEL' }, // 540 / 2.7 = $200
      { amount: 90, currency: 'EUR' }, // 90 × 3 / 2.7 = $100
    ])
    const actuals = await gatherMonthActuals('user-1', monthStart, monthEnd, {
      ...GEL_CTX,
      defaultCurrency: 'USD',
    })
    expect(actuals.incomeTotal).toBe(1300)
  })

  it('reads income only from the month window and treats an empty month as 0', async () => {
    ledger([])
    const actuals = await gatherMonthActuals('user-1', monthStart, monthEnd, GEL_CTX)
    expect(actuals.incomeTotal).toBe(0)
    const incomeCall = mockPrisma.transaction.findMany.mock.calls.find(
      ([args]) => (args as TxArgs).where.type === 'INCOME'
    )
    expect(incomeCall?.[0]).toMatchObject({
      where: { userId: 'user-1', type: 'INCOME', date: { gte: monthStart, lte: monthEnd } },
      select: { amount: true, currency: true },
    })
  })
})
