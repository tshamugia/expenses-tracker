import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    expense: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    paymentCard: { findFirst: vi.fn() },
    payment: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    category: { findFirst: vi.fn() },
    transaction: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/services/notification-service', () => ({
  notifyPastOrOverdueExpense: vi.fn(),
}))
vi.mock('@/lib/db/expense-queries', () => ({
  findExpensesByUserId: vi.fn(),
  findExpensesWithFilters: vi.fn(),
  findExpenseById: vi.fn(),
  findExpensesByDateRange: vi.fn(),
  findOverdueExpenses: vi.fn(),
  findExpenseCategories: vi.fn(),
}))

import {
  createExpenseForUser,
  markExpensePaidForUser as markExpensePaid,
  updateExpenseForUser,
} from './expense-service'

const USER_ID = 'user-1'
const EXPENSE = {
  id: 'exp-1',
  userId: USER_ID,
  title: 'ბინის ქირა',
  amount: 800,
  currency: 'GEL',
  category: 'ბინა/კომუნალური',
  isRecurring: false,
  recurrenceRule: null,
  nextDueDate: new Date('2026-08-05'),
}
const PAYMENT = {
  id: 'pay-1',
  expenseId: 'exp-1',
  dueDate: new Date('2026-08-05'),
  amount: 800,
  paid: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.expense.findFirst.mockResolvedValue(EXPENSE)
  mockPrisma.payment.findFirst.mockResolvedValue(PAYMENT)
  mockPrisma.category.findFirst.mockResolvedValue({ id: 'cat-1' })
  // Run the $transaction callback against the same mock (tx === prisma)
  mockPrisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(mockPrisma))
  mockPrisma.payment.updateMany.mockResolvedValue({ count: 1 })
  mockPrisma.expense.findUnique.mockResolvedValue({
    ...EXPENSE,
    payments: [{ ...PAYMENT, paid: true }],
  })
})

describe('markExpensePaid', () => {
  it("rejects an expense the user doesn't own", async () => {
    mockPrisma.expense.findFirst.mockResolvedValue(null)

    const result = await markExpensePaid(USER_ID, 'exp-1')

    expect(result.success).toBe(false)
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
  })

  it('fails when there is no unpaid payment', async () => {
    mockPrisma.payment.findFirst.mockResolvedValue(null)

    const result = await markExpensePaid(USER_ID, 'exp-1')

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/no unpaid payment/i)
  })

  it('marks the payment paid AND writes the ledger entry in one $transaction', async () => {
    const result = await markExpensePaid(USER_ID, 'exp-1')

    expect(result.success).toBe(true)
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mockPrisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-1', paid: false },
      data: expect.objectContaining({ paid: true }),
    })
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER_ID,
        type: 'EXPENSE',
        amount: 800,
        currency: 'GEL',
        categoryId: 'cat-1',
        expenseId: 'exp-1',
        entrySource: 'MANUAL',
      }),
    })
  })

  it('records the given entry source on the ledger entry (MCP writes CLAUDE)', async () => {
    const result = await markExpensePaid(USER_ID, 'exp-1', 'CLAUDE')

    expect(result.success).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ entrySource: 'CLAUDE' }),
    })
  })

  it('links the ledger entry without a category when the expense has none', async () => {
    mockPrisma.expense.findFirst.mockResolvedValue({ ...EXPENSE, category: null })

    const result = await markExpensePaid(USER_ID, 'exp-1')

    expect(result.success).toBe(true)
    expect(mockPrisma.category.findFirst).not.toHaveBeenCalled()
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ categoryId: null }),
    })
  })

  it('fails as a whole when the atomic write fails — neither record persists', async () => {
    mockPrisma.$transaction.mockRejectedValue(new Error('db down'))

    const result = await markExpensePaid(USER_ID, 'exp-1')

    expect(result.success).toBe(false)
    expect(result.error).toBe('db down')
    // payment must not be re-marked outside the failed transaction
    expect(mockPrisma.expense.update).not.toHaveBeenCalled()
  })

  it('writes no second ledger entry when a concurrent request already paid it (double-click)', async () => {
    mockPrisma.payment.updateMany.mockResolvedValue({ count: 0 })

    const result = await markExpensePaid(USER_ID, 'exp-1')

    expect(result).toEqual({ success: false, error: 'This payment is already paid' })
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
    expect(mockPrisma.payment.create).not.toHaveBeenCalled()
    expect(mockPrisma.expense.update).not.toHaveBeenCalled()
  })
})

describe('payment card ownership', () => {
  it("createExpenseForUser refuses another user's payment card", async () => {
    mockPrisma.paymentCard.findFirst.mockResolvedValue(null)

    const result = await createExpenseForUser(USER_ID, {
      title: 'Netflix',
      amount: 10,
      paymentCardId: 'card-foreign',
    })

    expect(result).toEqual({ success: false, error: 'Payment card not found or access denied' })
    expect(mockPrisma.paymentCard.findFirst).toHaveBeenCalledWith({
      where: { id: 'card-foreign', userId: USER_ID },
      select: { id: true },
    })
    expect(mockPrisma.expense.create).not.toHaveBeenCalled()
  })

  it("updateExpenseForUser refuses another user's payment card", async () => {
    mockPrisma.paymentCard.findFirst.mockResolvedValue(null)

    const result = await updateExpenseForUser(USER_ID, 'exp-1', { paymentCardId: 'card-foreign' })

    expect(result).toEqual({ success: false, error: 'Payment card not found or access denied' })
    expect(mockPrisma.expense.update).not.toHaveBeenCalled()
  })

  it('createExpenseForUser writes the given user, not one from the input', async () => {
    mockPrisma.expense.create.mockResolvedValue({ id: 'exp-2' })
    mockPrisma.expense.findUnique.mockResolvedValue({ ...EXPENSE, id: 'exp-2', payments: [] })

    const result = await createExpenseForUser(USER_ID, {
      title: 'Gym',
      amount: 50,
      userId: 'user-other',
    } as never)

    expect(result.success).toBe(true)
    expect(mockPrisma.paymentCard.findFirst).not.toHaveBeenCalled()
    expect(mockPrisma.expense.create.mock.calls[0][0].data.userId).toBe(USER_ID)
  })
})
