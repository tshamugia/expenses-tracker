import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    expense: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    paymentCard: { findFirst: vi.fn() },
    payment: {
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
    category: { findFirst: vi.fn() },
    transaction: { create: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({
  getDefaultCurrency: vi.fn().mockResolvedValue('EUR'),
}))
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
  getExpensesForUser,
  markExpensePaidForUser as markExpensePaid,
  skipExpensePaymentForUser,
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
      where: { id: 'pay-1', paid: false, skippedAt: null },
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

  it("createExpenseForUser defaults the currency to the user's default currency", async () => {
    mockPrisma.expense.create.mockResolvedValue({ id: 'exp-3' })
    mockPrisma.expense.findUnique.mockResolvedValue({ ...EXPENSE, id: 'exp-3', payments: [] })

    await createExpenseForUser(USER_ID, { title: 'Gym', amount: 50 })
    expect(mockPrisma.expense.create.mock.calls[0][0].data.currency).toBe('EUR')

    await createExpenseForUser(USER_ID, { title: 'Gym', amount: 50, currency: 'GEL' })
    expect(mockPrisma.expense.create.mock.calls[1][0].data.currency).toBe('GEL')
  })

  it('updateExpenseForUser keeps the linked card when paymentCardId is omitted', async () => {
    mockPrisma.expense.update.mockResolvedValue({ ...EXPENSE, paymentCardId: 'card-1', payments: [] })

    const result = await updateExpenseForUser(USER_ID, 'exp-1', { title: 'Rent' })

    expect(result.success).toBe(true)
    const { data } = mockPrisma.expense.update.mock.calls[0][0]
    expect(data.paymentCardId).toBeUndefined()
    expect(mockPrisma.paymentCard.findFirst).not.toHaveBeenCalled()
  })

  it('updateExpenseForUser unlinks the card when paymentCardId is null', async () => {
    mockPrisma.expense.update.mockResolvedValue({ ...EXPENSE, paymentCardId: null, payments: [] })

    await updateExpenseForUser(USER_ID, 'exp-1', { paymentCardId: null })

    expect(mockPrisma.expense.update.mock.calls[0][0].data.paymentCardId).toBeNull()
  })

  it('updateExpenseForUser links an owned card', async () => {
    mockPrisma.paymentCard.findFirst.mockResolvedValue({ id: 'card-2' })
    mockPrisma.expense.update.mockResolvedValue({ ...EXPENSE, paymentCardId: 'card-2', payments: [] })

    await updateExpenseForUser(USER_ID, 'exp-1', { paymentCardId: 'card-2' })

    expect(mockPrisma.expense.update.mock.calls[0][0].data.paymentCardId).toBe('card-2')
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

describe('updateExpenseForUser keeps the current Payment in sync', () => {
  const updatedExpense = (overrides: Record<string, unknown> = {}) => ({
    ...EXPENSE,
    payments: [],
    ...overrides,
  })

  beforeEach(() => {
    mockPrisma.payment.update.mockReturnValue('payment-write')
    mockPrisma.payment.create.mockReturnValue('payment-create')
    mockPrisma.expense.update.mockReturnValue('expense-write')
    mockPrisma.$transaction.mockImplementation(async () => [
      {},
      updatedExpense({ amount: 950 }),
    ])
  })

  it('moves the pending payment to the new date and amount in one $transaction', async () => {
    const newDate = new Date('2026-08-20')

    const result = await updateExpenseForUser(USER_ID, 'exp-1', { amount: 950, nextDueDate: newDate })

    expect(result.success).toBe(true)
    expect(mockPrisma.payment.findFirst).toHaveBeenCalledWith({
      where: { expenseId: 'exp-1', paid: false, skippedAt: null },
      orderBy: { dueDate: 'asc' },
    })
    expect(mockPrisma.payment.update).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: { amount: 950, dueDate: newDate, snoozedUntil: null },
    })
    // payment write first, so the returned expense includes the moved payment
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(['payment-write', 'expense-write'])
    // a new date re-anchors the schedule's day of month
    expect(mockPrisma.expense.update.mock.calls[0][0].data.startDate).toBe(newDate)
  })

  it('drops the other open occurrences of a recurring bill when its due date moves', async () => {
    mockPrisma.expense.findFirst.mockResolvedValue({ ...EXPENSE, isRecurring: true })
    mockPrisma.payment.deleteMany.mockReturnValue('stale-delete')
    mockPrisma.$transaction.mockImplementation(async () => [{}, {}, updatedExpense()])
    const newDate = new Date('2026-08-20')

    const result = await updateExpenseForUser(USER_ID, 'exp-1', { nextDueDate: newDate })

    expect(result.success).toBe(true)
    expect(mockPrisma.payment.deleteMany).toHaveBeenCalledWith({
      where: { expenseId: 'exp-1', paid: false, skippedAt: null, id: { not: 'pay-1' } },
    })
    expect(mockPrisma.$transaction).toHaveBeenCalledWith([
      'stale-delete',
      'payment-write',
      'expense-write',
    ])
  })

  it('keeps the other occurrences when only the amount of a recurring bill changes', async () => {
    mockPrisma.expense.findFirst.mockResolvedValue({ ...EXPENSE, isRecurring: true })

    await updateExpenseForUser(USER_ID, 'exp-1', { amount: 950 })

    expect(mockPrisma.payment.deleteMany).not.toHaveBeenCalled()
  })

  it('changes only the amount when the date is unchanged (snooze kept)', async () => {
    await updateExpenseForUser(USER_ID, 'exp-1', {
      amount: 950,
      nextDueDate: new Date('2026-08-05T12:00:00Z'),
    })

    const { data } = mockPrisma.payment.update.mock.calls[0][0]
    expect(data.amount).toBe(950)
    expect(data).not.toHaveProperty('snoozedUntil')
    expect(mockPrisma.expense.update.mock.calls[0][0].data.startDate).toBeUndefined()
  })

  it('creates a pending payment when the bill had none and now gets a due date', async () => {
    mockPrisma.payment.findFirst.mockResolvedValue(null)
    const newDate = new Date('2026-09-01')

    await updateExpenseForUser(USER_ID, 'exp-1', { nextDueDate: newDate })

    expect(mockPrisma.payment.create).toHaveBeenCalledWith({
      data: { expenseId: 'exp-1', dueDate: newDate, amount: 800, paid: false },
    })
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(['payment-create', 'expense-write'])
  })

  it('leaves payments alone when neither date nor amount changes', async () => {
    mockPrisma.expense.update.mockResolvedValue(updatedExpense({ title: 'Rent' }))

    const result = await updateExpenseForUser(USER_ID, 'exp-1', { title: 'Rent' })

    expect(result.success).toBe(true)
    expect(mockPrisma.payment.findFirst).not.toHaveBeenCalled()
    expect(mockPrisma.payment.update).not.toHaveBeenCalled()
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
  })
})

describe('month-end recurring bills', () => {
  it('rolls a 31st bill back to the 31st after a short month', async () => {
    mockPrisma.expense.findFirst.mockResolvedValue({
      ...EXPENSE,
      isRecurring: true,
      recurrenceRule: 'RRULE:FREQ=MONTHLY;INTERVAL=1',
      startDate: new Date(2026, 0, 31),
      nextDueDate: new Date(2026, 1, 28),
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 2, 1, 10, 0)) // paid on Mar 1
    mockPrisma.payment.findFirst
      .mockResolvedValueOnce({ ...PAYMENT, dueDate: new Date(2026, 1, 28) }) // unpaid Feb payment
      .mockResolvedValueOnce({ dueDate: new Date(2026, 1, 28) }) // latest in the schedule
      .mockResolvedValueOnce({ dueDate: new Date(2026, 2, 31) }) // earliest open afterwards

    try {
      await markExpensePaid(USER_ID, 'exp-1')
    } finally {
      vi.useRealTimers()
    }

    expect(mockPrisma.payment.create).toHaveBeenCalledTimes(1)
    expect(mockPrisma.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ dueDate: new Date(2026, 2, 31) }),
    })
    expect(mockPrisma.expense.update).toHaveBeenCalledWith({
      where: { id: 'exp-1' },
      data: { nextDueDate: new Date(2026, 2, 31) },
    })
  })

  it('createExpenseForUser anchors the schedule on the first due date', async () => {
    mockPrisma.expense.create.mockResolvedValue({ id: 'exp-2' })
    mockPrisma.payment.create.mockResolvedValue({ id: 'pay-2' })
    mockPrisma.expense.findUnique.mockResolvedValue({ ...EXPENSE, id: 'exp-2', payments: [] })
    const due = new Date('2099-01-31')

    await createExpenseForUser(USER_ID, { title: 'Rent', amount: 800, currency: 'GEL', nextDueDate: due })

    expect(mockPrisma.expense.create.mock.calls[0][0].data.startDate).toBe(due)
  })
})

describe('skipExpensePaymentForUser', () => {
  const RECURRING = {
    ...EXPENSE,
    isRecurring: true,
    recurrenceRule: 'RRULE:FREQ=MONTHLY;INTERVAL=1',
    startDate: new Date(2026, 7, 5),
    nextDueDate: new Date(2026, 7, 5),
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 7, 3, 10, 0)) // Aug 3, bill due Aug 5
    mockPrisma.expense.findFirst.mockResolvedValue(RECURRING)
    mockPrisma.payment.updateMany.mockResolvedValue({ count: 1 })
    mockPrisma.payment.findFirst
      .mockResolvedValueOnce({ ...PAYMENT, dueDate: new Date(2026, 7, 5) }) // current open payment
      .mockResolvedValueOnce({ dueDate: new Date(2026, 7, 5) }) // latest in the schedule
      .mockResolvedValueOnce(null) // nothing open once it is skipped
    mockPrisma.expense.findUnique.mockResolvedValue({
      ...RECURRING,
      nextDueDate: new Date(2026, 8, 5),
      payments: [],
    })
  })
  afterEach(() => vi.useRealTimers())

  it('marks the current payment skipped, with no ledger entry, and moves to next month', async () => {
    const result = await skipExpensePaymentForUser(USER_ID, 'exp-1')

    expect(result.success).toBe(true)
    expect(mockPrisma.payment.findFirst.mock.calls[0][0]).toEqual({
      where: { expenseId: 'exp-1', paid: false, skippedAt: null },
      orderBy: { dueDate: 'asc' },
    })
    expect(mockPrisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-1', paid: false, skippedAt: null },
      data: { skippedAt: new Date(2026, 7, 3, 10, 0) },
    })
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
    expect(mockPrisma.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ expenseId: 'exp-1', dueDate: new Date(2026, 8, 5), paid: false }),
    })
    expect(mockPrisma.expense.update).toHaveBeenCalledWith({
      where: { id: 'exp-1' },
      data: { nextDueDate: new Date(2026, 8, 5) },
    })
  })

  it("rejects an expense the user doesn't own (owner-scoped lookup)", async () => {
    mockPrisma.expense.findFirst.mockResolvedValue(null)

    const result = await skipExpensePaymentForUser(USER_ID, 'exp-1')

    expect(result.success).toBe(false)
    expect(mockPrisma.expense.findFirst).toHaveBeenCalledWith({
      where: { id: 'exp-1', userId: USER_ID },
    })
    expect(mockPrisma.payment.updateMany).not.toHaveBeenCalled()
  })

  it('refuses a one-off bill', async () => {
    mockPrisma.expense.findFirst.mockResolvedValue(EXPENSE)

    const result = await skipExpensePaymentForUser(USER_ID, 'exp-1')

    expect(result).toEqual({ success: false, error: 'Only a recurring payment can be skipped' })
    expect(mockPrisma.payment.updateMany).not.toHaveBeenCalled()
  })

  it('does nothing when the payment was paid or skipped meanwhile', async () => {
    mockPrisma.payment.updateMany.mockResolvedValue({ count: 0 })

    const result = await skipExpensePaymentForUser(USER_ID, 'exp-1')

    expect(result.success).toBe(false)
    expect(mockPrisma.payment.create).not.toHaveBeenCalled()
  })
})

describe('getExpensesForUser fills recurring bills first', () => {
  it('runs the schedule fill for this user before reading', async () => {
    mockPrisma.expense.findMany.mockResolvedValue([])

    const result = await getExpensesForUser(USER_ID)

    expect(result.success).toBe(true)
    // fill query (recurring bills of this user), then the list query
    expect(mockPrisma.expense.findMany).toHaveBeenCalledTimes(2)
    expect(mockPrisma.expense.findMany.mock.calls[0][0].where).toEqual({
      userId: USER_ID,
      isRecurring: true,
      recurrenceRule: { not: null },
    })
  })

  it('still lists the bills when the fill fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPrisma.expense.findMany
      .mockRejectedValueOnce(new Error('lock timeout'))
      .mockResolvedValueOnce([])

    const result = await getExpensesForUser(USER_ID)

    expect(result).toEqual({ success: true, data: [] })
  })
})
