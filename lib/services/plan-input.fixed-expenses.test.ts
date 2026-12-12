import { beforeEach, describe, expect, it, vi } from 'vitest'

// gatherPlanInput — recurring bills vs. category averages (issue #24)

const { mockPrisma, mockGetContext, mockForecast } = vi.hoisted(() => ({
  mockPrisma: {
    expense: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    transaction: { findMany: vi.fn() },
    debtScheduleItem: { findMany: vi.fn() },
    goal: { findMany: vi.fn() },
    monthlyPlan: { findUnique: vi.fn() },
  },
  mockGetContext: vi.fn(),
  mockForecast: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({
  getCurrencyContext: mockGetContext,
}))
vi.mock('@/lib/services/income-forecast-service', () => ({
  computeIncomeForecastForUser: mockForecast,
}))

import { gatherPlanInput } from './plan-input'

const USER_ID = 'user-1'
const MONTH = '2026-04'

const MONTHLY = 'RRULE:FREQ=MONTHLY;INTERVAL=1'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetContext.mockResolvedValue({
    defaultCurrency: 'GEL',
    usdRate: null,
    eurRate: null,
  })
  mockForecast.mockResolvedValue({
    forecast: {
      stableTotal: 3000,
      variableEstimate: 0,
      total: 3000,
      method: 'no_history',
      monthsOfHistory: 0,
    },
  })
  mockPrisma.expense.findMany.mockResolvedValue([])
  mockPrisma.category.findMany.mockResolvedValue([])
  mockPrisma.transaction.findMany.mockResolvedValue([])
  mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
  mockPrisma.goal.findMany.mockResolvedValue([])
  mockPrisma.monthlyPlan.findUnique.mockResolvedValue(null)
})

describe('gatherPlanInput — recurring bills', () => {
  it('plans 1,000 rent once, not again inside the FIXED category average', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([
      { id: 'exp-rent', title: 'Rent', amount: 1000, currency: 'GEL', recurrenceRule: MONTHLY },
    ])
    mockPrisma.category.findMany.mockResolvedValue([
      { id: 'cat-housing', categoryName: 'Housing', kind: 'FIXED', monthlyLimit: null },
    ])
    // Three paid rent instalments mirrored into the ledger by markPaid
    mockPrisma.transaction.findMany.mockResolvedValue([
      { categoryId: 'cat-housing', amount: 1000, currency: 'GEL', expenseId: 'exp-rent' },
      { categoryId: 'cat-housing', amount: 1000, currency: 'GEL', expenseId: 'exp-rent' },
      { categoryId: 'cat-housing', amount: 1000, currency: 'GEL', expenseId: 'exp-rent' },
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    expect(input.mandatoryFixed).toEqual([
      { label: 'Rent', amount: 1000, refId: 'exp-rent' },
    ])
    const mandatoryTotal = input.mandatoryFixed.reduce((s, m) => s + m.amount, 0)
    expect(mandatoryTotal).toBe(1000) // was 2000 before the fix
  })

  it('still averages unlinked FIXED spend and spend linked to a non-recurring expense', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([
      { id: 'exp-rent', title: 'Rent', amount: 1000, currency: 'GEL', recurrenceRule: MONTHLY },
    ])
    mockPrisma.category.findMany.mockResolvedValue([
      { id: 'cat-housing', categoryName: 'Housing', kind: 'FIXED', monthlyLimit: null },
    ])
    mockPrisma.transaction.findMany.mockResolvedValue([
      { categoryId: 'cat-housing', amount: 1000, currency: 'GEL', expenseId: 'exp-rent' },
      { categoryId: 'cat-housing', amount: 210, currency: 'GEL', expenseId: null },
      { categoryId: 'cat-housing', amount: 90, currency: 'GEL', expenseId: 'exp-one-off' },
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    expect(input.mandatoryFixed).toEqual([
      { label: 'Rent', amount: 1000, refId: 'exp-rent' },
      { label: 'Housing', amount: 100, refId: 'cat-housing' }, // (210 + 90) / 3
    ])
  })

  it('leaves recurring-bill payments out of a variable category target too', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([
      { id: 'exp-stream', title: 'Streaming', amount: 30, currency: 'GEL', recurrenceRule: MONTHLY },
    ])
    mockPrisma.category.findMany.mockResolvedValue([
      { id: 'cat-fun', categoryName: 'Entertainment', kind: 'VARIABLE', monthlyLimit: null },
    ])
    mockPrisma.transaction.findMany.mockResolvedValue([
      { categoryId: 'cat-fun', amount: 30, currency: 'GEL', expenseId: 'exp-stream' },
      { categoryId: 'cat-fun', amount: 30, currency: 'GEL', expenseId: 'exp-stream' },
      { categoryId: 'cat-fun', amount: 30, currency: 'GEL', expenseId: 'exp-stream' },
      { categoryId: 'cat-fun', amount: 150, currency: 'GEL', expenseId: null },
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    expect(input.mandatoryFixed).toEqual([
      { label: 'Streaming', amount: 30, refId: 'exp-stream' },
    ])
    expect(input.variableTargets).toEqual([
      { categoryId: 'cat-fun', label: 'Entertainment', amount: 50 }, // 150 / 3
    ])
  })

  it('normalises each recurring bill to a monthly amount by its cadence', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([
      { id: 'exp-ins', title: 'Insurance', amount: 1200, currency: 'GEL', recurrenceRule: 'RRULE:FREQ=YEARLY;INTERVAL=1' },
      { id: 'exp-tax', title: 'Property tax', amount: 300, currency: 'GEL', recurrenceRule: 'RRULE:FREQ=MONTHLY;INTERVAL=3' },
      { id: 'exp-gym', title: 'Gym', amount: 30, currency: 'GEL', recurrenceRule: 'RRULE:FREQ=WEEKLY;INTERVAL=1' },
      { id: 'exp-rent', title: 'Rent', amount: 1000, currency: 'GEL', recurrenceRule: MONTHLY },
      { id: 'exp-net', title: 'Internet', amount: 50, currency: 'GEL', recurrenceRule: null },
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    expect(input.mandatoryFixed).toEqual([
      { label: 'Insurance', amount: 100, refId: 'exp-ins' }, // was 1200 every month
      { label: 'Property tax', amount: 100, refId: 'exp-tax' },
      { label: 'Gym', amount: 130, refId: 'exp-gym' }, // 30 × 52 / 12
      { label: 'Rent', amount: 1000, refId: 'exp-rent' },
      { label: 'Internet', amount: 50, refId: 'exp-net' }, // no rule → monthly
    ])
  })

  it('reads the cadence and the expense link from the database', async () => {
    await gatherPlanInput(USER_ID, MONTH)

    expect(mockPrisma.expense.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: USER_ID, isRecurring: true },
        select: expect.objectContaining({ id: true, recurrenceRule: true }),
      })
    )
    expect(mockPrisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ categoryId: true, expenseId: true }),
      })
    )
  })
})
