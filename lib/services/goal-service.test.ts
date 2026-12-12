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
