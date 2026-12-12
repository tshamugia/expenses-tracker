import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockGetContext, mockNotifyTarget } = vi.hoisted(() => ({
  mockPrisma: {
    goal: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    expense: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    transaction: { findMany: vi.fn() },
  },
  mockGetContext: vi.fn(),
  mockNotifyTarget: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({
  getCurrencyContext: mockGetContext,
}))
vi.mock('@/lib/services/notification-service', () => ({
  notifyReserveTargetChanged: mockNotifyTarget,
}))

import {
  computeMandatoryMonthly,
  recalcReserveTargetForUser,
} from './reserve-target-service'

const USER_ID = 'user-1'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetContext.mockResolvedValue({
    defaultCurrency: 'GEL',
    usdRate: null,
    eurRate: null,
  })
  mockPrisma.expense.findMany.mockResolvedValue([])
  mockPrisma.category.findMany.mockResolvedValue([])
  mockPrisma.transaction.findMany.mockResolvedValue([])
  mockNotifyTarget.mockResolvedValue({ success: true })
})

describe('computeMandatoryMonthly', () => {
  it('sums active fixed expenses and the 3-month FIXED category average', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([
      { amount: 800, currency: 'GEL' },
      { amount: 400, currency: 'GEL' },
    ])
    mockPrisma.category.findMany.mockResolvedValue([{ id: 'cat-fixed' }])
    // 2700 over 3 months → 900/mo average
    mockPrisma.transaction.findMany.mockResolvedValue([
      { amount: 900, currency: 'GEL' },
      { amount: 900, currency: 'GEL' },
      { amount: 900, currency: 'GEL' },
    ])

    const { mandatoryMonthly } = await computeMandatoryMonthly(USER_ID)
    expect(mandatoryMonthly).toBe(2100) // 1200 fixed + 900 avg
  })

  it('does not count a recurring bill twice via its paid transactions (issue #24)', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([
      { id: 'exp-rent', amount: 1000, currency: 'GEL', recurrenceRule: 'RRULE:FREQ=MONTHLY;INTERVAL=1' },
    ])
    mockPrisma.category.findMany.mockResolvedValue([{ id: 'cat-rent' }])
    // Three paid rent instalments mirrored into the ledger by markPaid
    mockPrisma.transaction.findMany.mockResolvedValue([
      { amount: 1000, currency: 'GEL', expenseId: 'exp-rent' },
      { amount: 1000, currency: 'GEL', expenseId: 'exp-rent' },
      { amount: 1000, currency: 'GEL', expenseId: 'exp-rent' },
    ])

    const { mandatoryMonthly } = await computeMandatoryMonthly(USER_ID)
    expect(mandatoryMonthly).toBe(1000) // was 2000 before the fix
  })

  it('keeps unlinked FIXED spend and spend linked to a non-recurring expense in the average', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([
      { id: 'exp-rent', amount: 1000, currency: 'GEL', recurrenceRule: 'RRULE:FREQ=MONTHLY;INTERVAL=1' },
    ])
    mockPrisma.category.findMany.mockResolvedValue([{ id: 'cat-fixed' }])
    mockPrisma.transaction.findMany.mockResolvedValue([
      { amount: 1000, currency: 'GEL', expenseId: 'exp-rent' }, // excluded
      { amount: 150, currency: 'GEL', expenseId: null }, // manual entry
      { amount: 150, currency: 'GEL', expenseId: 'exp-one-off' }, // not a recurring bill
    ])

    const { mandatoryMonthly } = await computeMandatoryMonthly(USER_ID)
    expect(mandatoryMonthly).toBe(1100) // 1000 rent + 300/3
  })

  it('normalises recurring bills to a monthly amount by cadence', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([
      { id: 'exp-ins', amount: 1200, currency: 'GEL', recurrenceRule: 'RRULE:FREQ=YEARLY;INTERVAL=1' },
      { id: 'exp-tax', amount: 300, currency: 'GEL', recurrenceRule: 'RRULE:FREQ=MONTHLY;INTERVAL=3' },
      { id: 'exp-gym', amount: 30, currency: 'GEL', recurrenceRule: 'RRULE:FREQ=WEEKLY;INTERVAL=1' },
      { id: 'exp-net', amount: 50, currency: 'GEL', recurrenceRule: null },
    ])

    const { mandatoryMonthly } = await computeMandatoryMonthly(USER_ID)
    // 100 (yearly) + 100 (quarterly) + 130 (weekly 30 × 52/12) + 50 (no rule → monthly)
    expect(mandatoryMonthly).toBe(380)
    // No FIXED categories → the transaction query is skipped
    expect(mockPrisma.transaction.findMany).not.toHaveBeenCalled()
  })
})

describe('recalcReserveTargetForUser', () => {
  it('returns null when the user has no emergency fund', async () => {
    mockPrisma.goal.findFirst.mockResolvedValue(null)
    const result = await recalcReserveTargetForUser(USER_ID)
    expect(result).toBeNull()
    expect(mockPrisma.goal.update).not.toHaveBeenCalled()
  })

  it('updates the target and notifies on a >10% move', async () => {
    mockPrisma.goal.findFirst.mockResolvedValue({
      id: 'reserve-1',
      reserveStage: 1,
      targetAmount: 2000,
      currency: 'GEL',
    })
    // mandatory 2400 → stage-1 target 2400 (20% up)
    mockPrisma.expense.findMany.mockResolvedValue([{ amount: 2400, currency: 'GEL' }])

    const result = await recalcReserveTargetForUser(USER_ID)

    expect(result).toEqual(
      expect.objectContaining({ changed: true, oldTarget: 2000, newTarget: 2400 })
    )
    expect(mockPrisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'reserve-1' },
      data: { targetAmount: 2400 },
    })
    expect(mockNotifyTarget).toHaveBeenCalled()
  })

  it('does not notify on a small (<10%) move', async () => {
    mockPrisma.goal.findFirst.mockResolvedValue({
      id: 'reserve-1',
      reserveStage: 1,
      targetAmount: 2000,
      currency: 'GEL',
    })
    // mandatory 2100 → 5% up
    mockPrisma.expense.findMany.mockResolvedValue([{ amount: 2100, currency: 'GEL' }])

    const result = await recalcReserveTargetForUser(USER_ID)

    expect(result?.changed).toBe(true)
    expect(mockPrisma.goal.update).toHaveBeenCalled()
    expect(mockNotifyTarget).not.toHaveBeenCalled()
  })

  it('is a no-op (no update) when the target is unchanged', async () => {
    mockPrisma.goal.findFirst.mockResolvedValue({
      id: 'reserve-1',
      reserveStage: 1,
      targetAmount: 2000,
      currency: 'GEL',
    })
    mockPrisma.expense.findMany.mockResolvedValue([{ amount: 2000, currency: 'GEL' }])

    const result = await recalcReserveTargetForUser(USER_ID)

    expect(result?.changed).toBe(false)
    expect(mockPrisma.goal.update).not.toHaveBeenCalled()
  })
})
