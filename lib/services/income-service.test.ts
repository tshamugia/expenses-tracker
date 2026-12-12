import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockContext, mockAccrue, mockRegeneratePlan } = vi.hoisted(() => ({
  mockPrisma: {
    incomeSource: { findFirst: vi.fn() },
    transaction: { create: vi.fn(), findMany: vi.fn() },
    goalContribution: { findMany: vi.fn() },
  },
  mockContext: vi.fn(),
  mockAccrue: vi.fn(),
  mockRegeneratePlan: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({
  getCurrencyContext: mockContext,
}))
vi.mock('@/lib/services/income-accrual', () => ({
  accrueStableIncomeForUser: mockAccrue,
}))
vi.mock('@/lib/services/plan-generation', () => ({
  regenerateCurrentPlan: mockRegeneratePlan,
}))

import { recordIncomeForUser } from './income-service'

const USER_ID = 'user-1'
const NOW = new Date('2026-09-15T10:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  mockContext.mockResolvedValue({ defaultCurrency: 'GEL', usdRate: null, eurRate: null })
  mockPrisma.incomeSource.findFirst.mockResolvedValue({ id: 'src-2', userId: USER_ID, type: 'VARIABLE' })
  mockPrisma.transaction.create.mockImplementation(async ({ data }) => ({ id: 'tx-1', ...data }))
  mockPrisma.transaction.findMany.mockResolvedValue([{ amount: 900, currency: 'GEL' }])
  mockPrisma.goalContribution.findMany.mockResolvedValue([])
})

describe('recordIncomeForUser — entrySource', () => {
  it('defaults to MANUAL (app income entry)', async () => {
    const result = await recordIncomeForUser(USER_ID, { amount: 900, incomeSourceId: 'src-2' }, NOW)

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'INCOME', amount: 900, entrySource: 'MANUAL' }),
    })
  })

  it('records the given source (CLAUDE from the MCP server), with the default date', async () => {
    const result = await recordIncomeForUser(USER_ID, { amount: 900 }, undefined, 'CLAUDE')

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'INCOME',
        amount: 900,
        incomeSourceId: null,
        date: expect.any(Date),
        entrySource: 'CLAUDE',
      }),
    })
    if (result.ok) {
      expect(result.data.transaction.entrySource).toBe('CLAUDE')
      expect(result.data.monthTotal).toBe(900)
    }
  })
})
