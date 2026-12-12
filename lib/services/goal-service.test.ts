import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockPrisma,
  mockComputeMandatory,
  mockNotifyAchieved,
  mockNotifyStage,
  mockNotifyWithdraw,
  mockRegenerateCurrentPlan,
} = vi.hoisted(() => ({
  mockComputeMandatory: vi.fn(),
  mockNotifyAchieved: vi.fn(),
  mockNotifyStage: vi.fn(),
  mockNotifyWithdraw: vi.fn(),
  mockRegenerateCurrentPlan: vi.fn(),
  mockPrisma: {
    goal: { findFirst: vi.fn(), update: vi.fn() },
    goalContribution: { create: vi.fn(), aggregate: vi.fn() },
    transaction: { create: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/reserve-target-service', () => ({
  computeMandatoryMonthly: mockComputeMandatory,
}))
vi.mock('@/lib/services/notification-service', () => ({
  notifyGoalAchieved: mockNotifyAchieved,
  notifyReserveStageReached: mockNotifyStage,
  notifyReserveWithdrawal: mockNotifyWithdraw,
}))
vi.mock('@/lib/services/plan-generation', () => ({
  regenerateCurrentPlan: mockRegenerateCurrentPlan,
}))
// Pulled in via goal-overview; not exercised by these tests
vi.mock('@/i18n/server-translator', () => ({
  getServerTranslator: async () => (key: string) => key,
}))
vi.mock('@/lib/services/plan-input', () => ({
  gatherPlanInput: vi.fn(),
  toMonthKey: () => '2026-08',
}))
vi.mock('@/lib/services/goal-plan-impact', () => ({
  computeGoalWhatIf: vi.fn(),
}))

import { contributeToGoalForUser, withdrawFromGoalForUser } from './goal-service'

const USER_ID = 'user-1'

function makeGoal(overrides = {}) {
  return {
    id: 'goal-1',
    userId: USER_ID,
    name: 'New laptop',
    targetAmount: 1500,
    currency: 'GEL',
    targetDate: null,
    monthlyContribution: null,
    priority: 2,
    status: 'ACTIVE',
    isEmergencyFund: false,
    reserveStage: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockNotifyAchieved.mockResolvedValue({ success: true })
  mockNotifyStage.mockResolvedValue({ success: true })
  mockNotifyWithdraw.mockResolvedValue({ success: true })
  mockRegenerateCurrentPlan.mockResolvedValue(true)
  // Run the $transaction callback against the same mock (tx === prisma)
  mockPrisma.$transaction.mockImplementation(
    async (cb: (tx: unknown) => unknown) => cb(mockPrisma)
  )
  mockPrisma.transaction.create.mockResolvedValue({ id: 'tx-1' })
  mockPrisma.goalContribution.create.mockResolvedValue({})
  mockPrisma.goal.findFirst.mockResolvedValue(makeGoal())
  mockPrisma.goalContribution.aggregate.mockResolvedValue({ _sum: { amount: 500 } })
})

describe('contributeToGoalForUser — entrySource', () => {
  it('defaults the ledger EXPENSE to MANUAL', async () => {
    const result = await contributeToGoalForUser(USER_ID, 'goal-1', { amount: 200 })

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'EXPENSE', amount: 200, entrySource: 'MANUAL' }),
    })
  })

  it('records the given source (CLAUDE from the MCP server)', async () => {
    const result = await contributeToGoalForUser(USER_ID, 'goal-1', { amount: 200 }, undefined, 'CLAUDE')

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'EXPENSE', amount: 200, entrySource: 'CLAUDE' }),
    })
  })
})

describe('withdrawFromGoalForUser — concurrency', () => {
  it('re-checks the balance under a row lock inside the transaction', async () => {
    const result = await withdrawFromGoalForUser(USER_ID, 'goal-1', { amount: 100, reason: 'car repair' })

    expect(result.ok).toBe(true)
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1)
    // once for the fast-path check, once inside the transaction
    expect(mockPrisma.goalContribution.aggregate).toHaveBeenCalledTimes(2)
  })

  it('refuses the second of two concurrent withdrawals instead of overdrawing', async () => {
    // Both requests saw 500 saved before the transaction; by the time the second
    // holds the lock, the first's 400 withdrawal has left only 100.
    mockPrisma.goalContribution.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 500 } })
      .mockResolvedValueOnce({ _sum: { amount: 100 } })

    const result = await withdrawFromGoalForUser(USER_ID, 'goal-1', { amount: 400, reason: 'car repair' })

    expect(result).toEqual({ ok: false, error: 'Cannot withdraw more than the saved amount' })
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
    expect(mockPrisma.goalContribution.create).not.toHaveBeenCalled()
  })
})

describe('contributeToGoalForUser — concurrency', () => {
  it('reads the balance for the achieved check under the row lock', async () => {
    // 1500 target, 1400 saved once the lock is held → this 200 crosses it
    mockPrisma.goalContribution.aggregate.mockResolvedValue({ _sum: { amount: 1400 } })

    const result = await contributeToGoalForUser(USER_ID, 'goal-1', { amount: 200 })

    expect(result).toEqual({ ok: true, data: { achieved: true } })
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1)
  })
})

describe('withdrawFromGoalForUser — entrySource', () => {
  it('defaults the ledger INCOME to MANUAL', async () => {
    const result = await withdrawFromGoalForUser(USER_ID, 'goal-1', { amount: 100, reason: 'car repair' })

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'INCOME', amount: 100, entrySource: 'MANUAL' }),
    })
  })

  it('records the given source (CLAUDE from the MCP server)', async () => {
    const result = await withdrawFromGoalForUser(
      USER_ID,
      'goal-1',
      { amount: 100, reason: 'car repair' },
      undefined,
      'CLAUDE'
    )

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'INCOME', amount: 100, entrySource: 'CLAUDE' }),
    })
  })
})
