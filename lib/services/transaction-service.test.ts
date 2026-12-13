import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, regenerateCurrentPlan } = vi.hoisted(() => {
  const mockPrisma = {
    transaction: { findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
    category: { findFirst: vi.fn() },
    debtScheduleItem: { findMany: vi.fn(), updateMany: vi.fn() },
    debt: { updateMany: vi.fn() },
    goalContribution: { findMany: vi.fn(), aggregate: vi.fn(), deleteMany: vi.fn() },
    goal: { updateMany: vi.fn() },
    incomeAccrualSkip: { createMany: vi.fn() },
    $transaction: vi.fn(),
  }
  // Interactive transactions run the callback against the same mock client
  mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mockPrisma))
  return { mockPrisma, regenerateCurrentPlan: vi.fn() }
})

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/plan-generation', () => ({ regenerateCurrentPlan }))

import { deleteTransactionForUser, updateTransactionForUser } from './transaction-service'

const USER = 'user-1'
const decimal = (n: number) => ({ toString: () => String(n), valueOf: () => n })
const tx = { id: 't1', userId: USER, type: 'EXPENSE', amount: decimal(18), currency: 'GEL', date: new Date('2026-09-01'), categoryId: 'c1', description: null }

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
  mockPrisma.goalContribution.findMany.mockResolvedValue([])
})

describe('updateTransactionForUser', () => {
  it("rejects another user's transaction", async () => {
    mockPrisma.transaction.findFirst.mockResolvedValue(null)
    expect(await updateTransactionForUser(USER, 't1', { amount: 5 })).toEqual({ ok: false, error: 'Transaction not found or access denied', code: 'transactionNotFound' })
    expect(mockPrisma.transaction.findFirst).toHaveBeenCalledWith({ where: { id: 't1', userId: USER } })
  })

  it('validates amount, currency, date and category ownership', async () => {
    mockPrisma.transaction.findFirst.mockResolvedValue(tx)
    expect(await updateTransactionForUser(USER, 't1', { amount: 0 })).toEqual({ ok: false, error: 'Amount must be greater than zero', code: 'amountPositive' })
    expect(await updateTransactionForUser(USER, 't1', { currency: 'BTC' })).toEqual({ ok: false, error: 'Unsupported currency', code: 'unsupportedCurrency' })
    expect(await updateTransactionForUser(USER, 't1', { date: new Date('nope') })).toEqual({ ok: false, error: 'Invalid date', code: 'invalidDate' })

    mockPrisma.category.findFirst.mockResolvedValue(null)
    expect(await updateTransactionForUser(USER, 't1', { categoryId: 'foreign' })).toEqual({ ok: false, error: 'Category not found or access denied', code: 'categoryNotFound' })
    expect(mockPrisma.category.findFirst).toHaveBeenCalledWith({ where: { id: 'foreign', userId: USER } })
    expect(mockPrisma.transaction.update).not.toHaveBeenCalled()
  })

  it('updates the given fields and serializes the amount; null clears the category', async () => {
    mockPrisma.transaction.findFirst.mockResolvedValue(tx)
    mockPrisma.transaction.update.mockResolvedValue({ ...tx, amount: decimal(25), categoryId: null })

    const r = await updateTransactionForUser(USER, 't1', { amount: 25, categoryId: null, description: 'lunch' })

    expect(mockPrisma.transaction.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { amount: 25, currency: undefined, date: undefined, categoryId: null, description: 'lunch' },
    })
    expect(mockPrisma.category.findFirst).not.toHaveBeenCalled()
    expect(r).toEqual({ ok: true, data: expect.objectContaining({ id: 't1', amount: 25, categoryId: null }) })
  })
})

describe('deleteTransactionForUser', () => {
  it('deletes only an owned transaction', async () => {
    mockPrisma.transaction.findFirst.mockResolvedValue(null)
    expect((await deleteTransactionForUser(USER, 't1')).ok).toBe(false)
    expect(mockPrisma.transaction.delete).not.toHaveBeenCalled()

    mockPrisma.transaction.findFirst.mockResolvedValue(tx)
    expect(await deleteTransactionForUser(USER, 't1')).toEqual({ ok: true, data: undefined })
    expect(mockPrisma.transaction.delete).toHaveBeenCalledWith({ where: { id: 't1' } })
  })
})

describe('deleteTransactionForUser cleans up what the transaction settled', () => {
  beforeEach(() => {
    mockPrisma.transaction.findFirst.mockResolvedValue(tx)
  })

  it('returns a debt installment to unpaid and re-opens a paid-off debt', async () => {
    mockPrisma.debtScheduleItem.findMany.mockResolvedValue([
      { id: 'item-1', debtId: 'debt-1', debt: { status: 'PAID_OFF' } },
    ])

    expect(await deleteTransactionForUser(USER, 't1')).toEqual({ ok: true, data: undefined })

    expect(mockPrisma.debtScheduleItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { transactionId: 't1', debt: { userId: USER } } })
    )
    expect(mockPrisma.debtScheduleItem.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['item-1'] } },
      data: { paid: false, paidAt: null, paidAmount: null, transactionId: null },
    })
    expect(mockPrisma.debt.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['debt-1'] }, userId: USER, status: 'PAID_OFF' },
      data: { status: 'ACTIVE' },
    })
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mockPrisma.transaction.delete).toHaveBeenCalledWith({ where: { id: 't1' } })
    expect(regenerateCurrentPlan).toHaveBeenCalledWith(USER)
  })

  it('removes a goal contribution and re-opens an achieved goal below target', async () => {
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { id: 'gc-1', goalId: 'goal-1', amount: decimal(300), goal: { status: 'ACHIEVED', targetAmount: decimal(1000) } },
    ])
    mockPrisma.goalContribution.aggregate.mockResolvedValue({ _sum: { amount: decimal(1000) } })

    expect((await deleteTransactionForUser(USER, 't1')).ok).toBe(true)

    expect(mockPrisma.goalContribution.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { transactionId: 't1', goal: { userId: USER } } })
    )
    expect(mockPrisma.goalContribution.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['gc-1'] } } })
    expect(mockPrisma.goal.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['goal-1'] }, userId: USER, status: 'ACHIEVED' },
      data: { status: 'ACTIVE' },
    })
    expect(mockPrisma.transaction.delete).toHaveBeenCalled()
  })

  it('keeps an achieved goal achieved when it stays at or above target', async () => {
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { id: 'gc-1', goalId: 'goal-1', amount: decimal(100), goal: { status: 'ACHIEVED', targetAmount: decimal(1000) } },
    ])
    mockPrisma.goalContribution.aggregate.mockResolvedValue({ _sum: { amount: decimal(1200) } })

    expect((await deleteTransactionForUser(USER, 't1')).ok).toBe(true)
    expect(mockPrisma.goal.updateMany).not.toHaveBeenCalled()
  })

  it('refuses to delete a contribution that later withdrawals depend on', async () => {
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { id: 'gc-1', goalId: 'goal-1', amount: decimal(500), goal: { status: 'ACTIVE', targetAmount: decimal(1000) } },
    ])
    // 500 in, 400 withdrawn → 100 saved; removing the 500 would leave -400
    mockPrisma.goalContribution.aggregate.mockResolvedValue({ _sum: { amount: decimal(100) } })

    const result = await deleteTransactionForUser(USER, 't1')

    expect(result.ok).toBe(false)
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    expect(mockPrisma.transaction.delete).not.toHaveBeenCalled()
  })

  it('deleting a withdrawal removes it (the saved total goes back up)', async () => {
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { id: 'gc-2', goalId: 'goal-1', amount: decimal(-200), goal: { status: 'ACTIVE', targetAmount: decimal(1000) } },
    ])
    mockPrisma.goalContribution.aggregate.mockResolvedValue({ _sum: { amount: decimal(300) } })

    expect((await deleteTransactionForUser(USER, 't1')).ok).toBe(true)
    expect(mockPrisma.goalContribution.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['gc-2'] } } })
  })

  it('remembers a deleted salary auto-accrual so it is not booked again', async () => {
    mockPrisma.transaction.findFirst.mockResolvedValue({
      ...tx,
      type: 'INCOME',
      entrySource: 'AUTO',
      externalId: 'auto:src-1:2026-09',
    })

    expect((await deleteTransactionForUser(USER, 't1')).ok).toBe(true)

    expect(mockPrisma.incomeAccrualSkip.createMany).toHaveBeenCalledWith({
      data: [{ userId: USER, externalId: 'auto:src-1:2026-09' }],
      skipDuplicates: true,
    })
    expect(mockPrisma.transaction.delete).toHaveBeenCalled()
    expect(regenerateCurrentPlan).not.toHaveBeenCalled()
  })

  it('a plain transaction touches nothing else', async () => {
    expect((await deleteTransactionForUser(USER, 't1')).ok).toBe(true)

    expect(mockPrisma.debtScheduleItem.updateMany).not.toHaveBeenCalled()
    expect(mockPrisma.goalContribution.deleteMany).not.toHaveBeenCalled()
    expect(mockPrisma.incomeAccrualSkip.createMany).not.toHaveBeenCalled()
    expect(regenerateCurrentPlan).not.toHaveBeenCalled()
  })
})
