import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockPrisma, mockGather, mockContext } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockGather: vi.fn(),
  mockContext: vi.fn(),
  mockPrisma: {
    monthlyPlan: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    planAllocation: { deleteMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    monthClose: { create: vi.fn(), findMany: vi.fn() },
    transaction: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    goalContribution: { findMany: vi.fn() },
    debtScheduleItem: { findMany: vi.fn() },
    debt: { findMany: vi.fn() },
    goal: { findMany: vi.fn() },
    notificationPreference: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
}))

vi.mock('@/auth', () => ({ auth: mockAuth }))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/services/plan-input', async (orig) => {
  const actual = await orig<typeof import('@/lib/services/plan-input')>()
  return { ...actual, gatherPlanInput: mockGather }
})
vi.mock('@/lib/services/spend-status-service', () => ({
  getCurrencyContext: mockContext,
}))

import {
  closeMonth,
  confirmPlan,
  generateMonthlyPlan,
  getActivePlan,
} from './plan-actions'

const USER_ID = 'user-1'
const CTX = { defaultCurrency: 'GEL', usdRate: null, eurRate: null }

const forecast = (total: number) => ({
  stableTotal: total,
  variableEstimate: 0,
  total,
  method: 'no_history' as const,
  monthsOfHistory: 0,
})

// Income rows returned for the gatherMonthActuals INCOME query; every other
// transaction query (expenses) sees an empty ledger.
function incomeLedger(rows: { amount: number; currency: string }[]) {
  mockPrisma.transaction.findMany.mockImplementation(
    async (args?: { where?: { type?: string } }) => (args?.where?.type === 'INCOME' ? rows : [])
  )
}

// Empty ledger for gatherMonthActuals-backed reads
function emptyLedger() {
  mockPrisma.transaction.findMany.mockResolvedValue([])
  mockPrisma.category.findMany.mockResolvedValue([])
  mockPrisma.goalContribution.findMany.mockResolvedValue([])
  mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
  mockPrisma.debt.findMany.mockResolvedValue([])
  mockPrisma.goal.findMany.mockResolvedValue([])
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuth.mockResolvedValue({ user: { id: USER_ID } })
  mockContext.mockResolvedValue(CTX)
  emptyLedger()
  // default $transaction runs the callback against the prisma mock
  mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
    typeof fn === 'function' ? fn(mockPrisma) : Promise.all(fn as unknown[])
  )
})

describe('generateMonthlyPlan', () => {
  it('rejects an unauthenticated user', async () => {
    mockAuth.mockResolvedValue(null)
    const r = await generateMonthlyPlan('2026-09')
    expect(r.success).toBe(false)
    expect(r.error).toBe('Unauthorized')
  })

  it('refuses to regenerate a CLOSED month', async () => {
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue({ id: 'p1', status: 'CLOSED' })
    const r = await generateMonthlyPlan('2026-09')
    expect(r.success).toBe(false)
    expect(r.error).toMatch(/closed/i)
  })

  it('generates and persists an active (CONFIRMED) plan via the waterfall', async () => {
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue(null)
    mockGather.mockResolvedValue({
      input: {
        forecast: forecast(5000),
        mandatoryFixed: [{ label: 'Rent', amount: 1000, refId: 'exp-1' }],
        variableTargets: [],
        debtInstallments: [{ debtId: 'd1', label: 'Loan', amount: 500 }],
        reserve: null,
        goals: [],
        conclusions: [],
        daysInMonth: 30,
      },
      currency: 'GEL',
      month: '2026-09',
      monthStart: new Date(2026, 8, 1),
      monthEnd: new Date(2026, 8, 30),
    })
    const created = {
      id: 'plan-1',
      userId: USER_ID,
      month: '2026-09',
      status: 'DRAFT',
      forecastIncome: 5000,
      forecastStable: 5000,
      forecastVariable: 0,
      actualIncome: null,
      safeToSpend: 3500,
      currency: 'GEL',
      confirmedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      allocations: [
        { id: 'a1', planId: 'plan-1', kind: 'MANDATORY', refId: 'exp-1', label: 'Rent', planned: 1000, actual: null },
        { id: 'a2', planId: 'plan-1', kind: 'DEBT', refId: 'd1', label: 'Loan', planned: 500, actual: null },
        { id: 'a3', planId: 'plan-1', kind: 'FREE', refId: null, label: 'Safe to spend', planned: 3500, actual: null },
      ],
    }
    mockPrisma.monthlyPlan.create.mockResolvedValue(created)
    mockPrisma.monthlyPlan.findFirstOrThrow.mockResolvedValue(created)

    const r = await generateMonthlyPlan('2026-09')
    expect(r.success).toBe(true)
    expect(mockPrisma.monthlyPlan.create).toHaveBeenCalledTimes(1)
    const createArg = mockPrisma.monthlyPlan.create.mock.calls[0][0]
    // Active immediately — no DRAFT/confirm step in the goal-driven model
    expect(createArg.data.status).toBe('CONFIRMED')
    // FREE = 5000 - 1000 - 500 = 3500
    expect(createArg.data.safeToSpend).toBe(3500)
    const freeAlloc = createArg.data.allocations.create.find((a: { kind: string }) => a.kind === 'FREE')
    expect(freeAlloc.planned).toBe(3500)
  })
})

describe('confirmPlan', () => {
  it('recomputes FREE from the forecast and marks the plan CONFIRMED', async () => {
    const plan = {
      id: 'plan-1',
      userId: USER_ID,
      status: 'DRAFT',
      month: '2026-09',
      forecastIncome: 5000,
      safeToSpend: 3500,
      allocations: [
        { id: 'a1', kind: 'MANDATORY', planned: 1000 },
        { id: 'a2', kind: 'DEBT', planned: 500 },
        { id: 'free', kind: 'FREE', planned: 3500 },
      ],
    }
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(plan)
    mockPrisma.monthlyPlan.findFirstOrThrow.mockResolvedValue({
      ...plan,
      status: 'CONFIRMED',
      forecastStable: 5000,
      forecastVariable: 0,
      actualIncome: null,
      currency: 'GEL',
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      allocations: plan.allocations.map((a) => ({ ...a, refId: null, label: a.kind, actual: null })),
    })

    // reduce the debt allocation to 300 → FREE should become 3700
    const r = await confirmPlan('plan-1', [{ allocationId: 'a2', planned: 300 }])
    expect(r.success).toBe(true)

    const planUpdate = mockPrisma.monthlyPlan.update.mock.calls.find(
      (c) => c[0].data.status === 'CONFIRMED'
    )
    expect(planUpdate?.[0].data.safeToSpend).toBe(3700)
    // FREE allocation updated to 3700
    const freeUpdate = mockPrisma.planAllocation.update.mock.calls.find((c) => c[0].where.id === 'free')
    expect(freeUpdate?.[0].data.planned).toBe(3700)
  })
})

describe('windfall recommendation', () => {
  it('surfaces an automatic (read-only) split when income beats the forecast', async () => {
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue({ id: 'plan-1' })
    mockPrisma.monthlyPlan.findFirstOrThrow.mockResolvedValue({
      id: 'plan-1',
      userId: USER_ID,
      status: 'CONFIRMED',
      month: '2026-09',
      forecastIncome: 4000,
      forecastStable: 4000,
      forecastVariable: 0,
      actualIncome: null,
      safeToSpend: 2000,
      currency: 'GEL',
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      allocations: [
        { id: 'free', kind: 'FREE', refId: null, label: 'Free', planned: 2000, actual: null },
      ],
    })
    // Actual income 4300 → 300 excess over the 4000 forecast
    incomeLedger([{ amount: 4300, currency: 'GEL' }])
    mockPrisma.notificationPreference.findUnique.mockResolvedValue({
      windfallDebtPct: 50,
      windfallGoalsPct: 30,
      windfallFreePct: 20,
    })

    const r = await getActivePlan('2026-09')
    expect(r.success).toBe(true)
    // 300 @ 50/30/20 → 150 / 90 / 60
    expect(r.data?.windfall).toEqual({ excess: 300, toDebt: 150, toGoals: 90, toFree: 60 })
  })

  it('offers no windfall when income does not beat the forecast', async () => {
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue({ id: 'plan-1' })
    mockPrisma.monthlyPlan.findFirstOrThrow.mockResolvedValue({
      id: 'plan-1',
      userId: USER_ID,
      status: 'CONFIRMED',
      month: '2026-09',
      forecastIncome: 4000,
      forecastStable: 4000,
      forecastVariable: 0,
      actualIncome: null,
      safeToSpend: 2000,
      currency: 'GEL',
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      allocations: [
        { id: 'free', kind: 'FREE', refId: null, label: 'Free', planned: 2000, actual: null },
      ],
    })
    incomeLedger([{ amount: 3800, currency: 'GEL' }])

    const r = await getActivePlan('2026-09')
    expect(r.success).toBe(true)
    expect(r.data?.windfall).toBeNull()
  })

  it('offers no windfall when the only excess is a goal/reserve withdrawal (issue #20)', async () => {
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue({ id: 'plan-1' })
    mockPrisma.monthlyPlan.findFirstOrThrow.mockResolvedValue({
      id: 'plan-1',
      userId: USER_ID,
      status: 'CONFIRMED',
      month: '2026-09',
      forecastIncome: 4000,
      forecastStable: 4000,
      forecastVariable: 0,
      actualIncome: null,
      safeToSpend: 2000,
      currency: 'GEL',
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      allocations: [
        { id: 'free', kind: 'FREE', refId: null, label: 'Free', planned: 2000, actual: null },
      ],
    })
    // INCOME ledger: salary 4000 (= forecast) + a 300 reserve withdrawal that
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
    mockPrisma.notificationPreference.findUnique.mockResolvedValue({
      windfallDebtPct: 50,
      windfallGoalsPct: 30,
      windfallFreePct: 20,
    })

    const r = await getActivePlan('2026-09')
    expect(r.success).toBe(true)
    // Before the fix the withdrawal read as 300 of excess income → false windfall
    expect(r.data?.windfall).toBeNull()
  })
})

describe('closeMonth', () => {
  it('aggregates actuals into an honest verdict and persists CLOSED atomically', async () => {
    const plan = {
      id: 'plan-1',
      userId: USER_ID,
      status: 'CONFIRMED',
      month: '2026-09',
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
    }
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue(plan)

    // Ledger: debt principal 180 cleared, reserve +300
    mockPrisma.debtScheduleItem.findMany.mockResolvedValue([
      { debtId: 'debt-1', principalPart: 180, payment: 500, paidAmount: 500, transactionId: 'tx-1', debt: { currency: 'GEL' } },
    ])
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { goalId: 'goal-res', amount: 300, transactionId: 'tx-2', goal: { isEmergencyFund: true, currency: 'GEL' } },
    ])

    const r = await closeMonth('plan-1', { conclusions: [] })
    expect(r.success).toBe(true)
    // netChange = 180 (debt) + 300 (reserve) + 0 - 0 = 480 → FORWARD
    expect(r.data?.verdict.kind).toBe('FORWARD')
    expect(r.data?.verdict.netChange).toBe(480)

    expect(mockPrisma.monthClose.create).toHaveBeenCalledTimes(1)
    const closeArg = mockPrisma.monthClose.create.mock.calls[0][0]
    expect(closeArg.data.verdict).toBe('FORWARD')
    expect(closeArg.data.debtPrincipalDelta).toBe(180)
    expect(closeArg.data.reserveDelta).toBe(300)

    const statusUpd = mockPrisma.monthlyPlan.update.mock.calls.find((c) => c[0].data.status === 'CLOSED')
    expect(statusUpd).toBeTruthy()
  })

  it('rejects closing an already-closed month', async () => {
    mockPrisma.monthlyPlan.findFirst.mockResolvedValue({
      id: 'plan-1',
      userId: USER_ID,
      status: 'CLOSED',
      close: { id: 'c1' },
      allocations: [],
    })
    const r = await closeMonth('plan-1')
    expect(r.success).toBe(false)
    expect(r.error).toMatch(/already closed/i)
  })
})

describe('getActivePlan', () => {
  it('auto-generates the month plan when none exists yet (fully automatic)', async () => {
    // No plan yet → getActivePlan + generatePlanForUser both see null
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue(null)
    mockGather.mockResolvedValue({
      input: {
        forecast: forecast(4000),
        mandatoryFixed: [{ label: 'Rent', amount: 1000, refId: 'exp-1' }],
        variableTargets: [],
        debtInstallments: [],
        reserve: null,
        goals: [
          { goalId: 'g-laptop', label: 'Laptop', monthlyContribution: 500, remaining: 1500, priority: 2 },
        ],
        conclusions: [],
        daysInMonth: 30,
      },
      currency: 'GEL',
      month: '2026-09',
      monthStart: new Date(2026, 8, 1),
      monthEnd: new Date(2026, 8, 30),
    })
    mockPrisma.monthlyPlan.create.mockResolvedValue({ id: 'plan-new' })
    mockPrisma.monthlyPlan.findFirstOrThrow.mockResolvedValue({
      id: 'plan-new',
      userId: USER_ID,
      status: 'CONFIRMED',
      month: '2026-09',
      forecastIncome: 4000,
      forecastStable: 4000,
      forecastVariable: 0,
      actualIncome: null,
      safeToSpend: 2500,
      currency: 'GEL',
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      allocations: [
        { id: 'm', kind: 'MANDATORY', refId: 'exp-1', label: 'Rent', planned: 1000, actual: null },
        { id: 'g', kind: 'GOAL', refId: 'g-laptop', label: 'Laptop', planned: 500, actual: null },
        { id: 'free', kind: 'FREE', refId: null, label: 'Free', planned: 2500, actual: null },
      ],
    })

    const r = await getActivePlan('2026-09')
    expect(r.success).toBe(true)
    expect(r.data).not.toBeNull()
    expect(mockPrisma.monthlyPlan.create).toHaveBeenCalledTimes(1)
    // X = the single laptop goal's 500; obligations = 1000; available = 3000
    expect(r.data?.setAside.requiredSetAside).toBe(500)
    expect(r.data?.setAside.obligations).toBe(1000)
    expect(r.data?.setAside.availableForGoals).toBe(3000)
    expect(r.data?.setAside.feasible).toBe(true)
  })

  it('computes remaining Safe to spend from the flexible pool minus discretionary spend', async () => {
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue({ id: 'plan-1' })
    mockPrisma.monthlyPlan.findFirstOrThrow.mockResolvedValue({
      id: 'plan-1',
      userId: USER_ID,
      status: 'CONFIRMED',
      month: '2026-09',
      forecastIncome: 5000,
      forecastStable: 5000,
      forecastVariable: 0,
      actualIncome: null,
      safeToSpend: 600,
      currency: 'GEL',
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      allocations: [
        { id: 'v', kind: 'VARIABLE', refId: 'cat-food', label: 'Food', planned: 400, actual: null },
        { id: 'free', kind: 'FREE', refId: null, label: 'Free', planned: 600, actual: null },
      ],
    })
    // discretionary spend of 200 (uncategorized expense)
    mockPrisma.transaction.findMany.mockResolvedValue([
      { id: 'tx-x', amount: 200, currency: 'GEL', categoryId: null, expenseId: null },
    ])

    const r = await getActivePlan('2026-09')
    expect(r.success).toBe(true)
    // flexible = 600 (free) + 400 (variable) = 1000; spent 200 → remaining 800
    expect(r.data?.safeToSpendMonth).toBe(800)
    expect(r.data?.spentFree).toBe(200)
    // The serialized plan must not carry the raw `allocations` relation — that
    // would leak Decimal `planned` values into the Client Component.
    expect(r.data?.plan).not.toHaveProperty('allocations')
  })
})
