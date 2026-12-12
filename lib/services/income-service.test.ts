import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockContext, mockAccrue, mockRegeneratePlan } = vi.hoisted(() => ({
  mockPrisma: {
    incomeSource: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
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

import {
  archiveIncomeSourceForUser,
  createIncomeSourceForUser,
  recordIncomeForUser,
  updateIncomeSourceForUser,
} from './income-service'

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

// Issue #28 — accrual restarts from the current month whenever a source starts
// accruing, so a resumed source doesn't back-fill and a new one gets this month
describe('income source accrual start (accrueFrom)', () => {
  const MONTH_START = new Date(2026, 8, 1) // NOW is 15 Sep 2026
  const NOW_LOCAL = new Date(2026, 8, 15, 12, 0)

  function stable(overrides = {}) {
    return {
      id: 'src-1',
      userId: USER_ID,
      name: 'Salary',
      type: 'STABLE',
      expectedAmount: 3500,
      currency: 'GEL',
      expectedDay: 10,
      isActive: true,
      accrueFrom: null,
      ...overrides,
    }
  }

  beforeEach(() => {
    mockPrisma.incomeSource.create.mockImplementation(async ({ data }) => ({ id: 'src-new', ...data }))
    mockPrisma.incomeSource.update.mockImplementation(async ({ data }) => ({ ...stable(), ...data }))
  })

  function updateData() {
    return mockPrisma.incomeSource.update.mock.calls[0][0].data
  }

  it('a new source accrues from the start of the current month', async () => {
    const result = await createIncomeSourceForUser(
      USER_ID,
      { name: 'Salary', type: 'STABLE', expectedAmount: 3500, expectedDay: 10 },
      NOW_LOCAL
    )
    expect(result.ok).toBe(true)
    expect(mockPrisma.incomeSource.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ accrueFrom: MONTH_START }),
    })
  })

  it('resuming a paused stable source restarts accrual this month', async () => {
    mockPrisma.incomeSource.findFirst.mockResolvedValue(stable({ isActive: false }))
    await updateIncomeSourceForUser(USER_ID, 'src-1', { isActive: true }, NOW_LOCAL)
    expect(updateData()).toEqual(expect.objectContaining({ isActive: true, accrueFrom: MONTH_START }))
  })

  it('switching a variable source to stable restarts accrual this month', async () => {
    mockPrisma.incomeSource.findFirst.mockResolvedValue(
      stable({ type: 'VARIABLE', expectedAmount: null })
    )
    await updateIncomeSourceForUser(
      USER_ID,
      'src-1',
      { type: 'STABLE', expectedAmount: 3500 },
      NOW_LOCAL
    )
    expect(updateData().accrueFrom).toEqual(MONTH_START)
  })

  it('editing an already-accruing source keeps its accrual start', async () => {
    mockPrisma.incomeSource.findFirst.mockResolvedValue(stable())
    await updateIncomeSourceForUser(USER_ID, 'src-1', { expectedAmount: 3800, name: 'Pay' }, NOW_LOCAL)
    expect(updateData()).not.toHaveProperty('accrueFrom')
  })

  it('pausing (archiving) does not touch the accrual start', async () => {
    mockPrisma.incomeSource.findFirst.mockResolvedValue(stable())
    await archiveIncomeSourceForUser(USER_ID, 'src-1')
    expect(updateData()).toEqual(expect.objectContaining({ isActive: false }))
    expect(updateData()).not.toHaveProperty('accrueFrom')
  })

  it('resuming a variable source does not start accrual', async () => {
    mockPrisma.incomeSource.findFirst.mockResolvedValue(
      stable({ type: 'VARIABLE', expectedAmount: null, isActive: false })
    )
    await updateIncomeSourceForUser(USER_ID, 'src-1', { isActive: true }, NOW_LOCAL)
    expect(updateData()).not.toHaveProperty('accrueFrom')
  })
})
