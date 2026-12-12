import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A tiny stateful stand-in for the Payment/Expense tables, so repeated runs
 * can be checked for duplicates.
 */
interface FakePayment {
  id: string
  expenseId: string
  dueDate: Date
  amount: number
  paid: boolean
  skippedAt: Date | null
}
interface FakeExpense {
  id: string
  userId: string
  amount: number
  isRecurring: boolean
  recurrenceRule: string | null
  startDate: Date | null
  nextDueDate: Date | null
}

const { db, mockPrisma } = vi.hoisted(() => {
  const db = { expenses: [] as FakeExpense[], payments: [] as FakePayment[], seq: 0 }

  type Where = { expenseId?: string; paid?: boolean; skippedAt?: null }
  const matches = (p: FakePayment, where: Where) =>
    (where.expenseId === undefined || p.expenseId === where.expenseId) &&
    (where.paid === undefined || p.paid === where.paid) &&
    (where.skippedAt === undefined || p.skippedAt === null)
  const sorted = (rows: FakePayment[], dir: 'asc' | 'desc') =>
    [...rows].sort((a, b) =>
      dir === 'asc'
        ? a.dueDate.getTime() - b.dueDate.getTime()
        : b.dueDate.getTime() - a.dueDate.getTime()
    )

  const mockPrisma = {
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
    payment: {
      findFirst: vi.fn(
        async ({ where, orderBy }: { where: Where; orderBy: { dueDate: 'asc' | 'desc' } }) =>
          sorted(db.payments.filter((p) => matches(p, where)), orderBy.dueDate)[0] ?? null
      ),
      create: vi.fn(async ({ data }: { data: Omit<FakePayment, 'id' | 'skippedAt'> }) => {
        const row = { ...data, amount: Number(data.amount), id: `pay-${++db.seq}`, skippedAt: null }
        db.payments.push(row)
        return row
      }),
    },
    expense: {
      findMany: vi.fn(
        async ({ where, distinct }: { where: { userId?: string }; distinct?: string[] }) => {
          const rows = db.expenses.filter(
            (e) =>
              e.isRecurring &&
              e.recurrenceRule !== null &&
              (where.userId === undefined || e.userId === where.userId)
          )
          if (distinct) {
            return [...new Set(rows.map((e) => e.userId))].map((userId) => ({ userId }))
          }
          return rows.map((e) => ({
            ...e,
            payments: sorted(
              db.payments.filter((p) => p.expenseId === e.id),
              'desc'
            ).slice(0, 1),
          }))
        }
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<FakeExpense> }) => {
          const row = db.expenses.find((e) => e.id === where.id)!
          Object.assign(row, data)
          return row
        }
      ),
    },
  }
  return { db, mockPrisma }
})

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import {
  MAX_CATCH_UP,
  ensureRecurringPaymentsForAllUsers,
  ensureRecurringPaymentsForUser,
  syncExpensePayments,
} from './recurring-payments'

const MONTHLY = 'RRULE:FREQ=MONTHLY;INTERVAL=1'
const TODAY = new Date(2026, 11, 12, 10, 0) // Dec 12, 2026

function addExpense(over: Partial<FakeExpense> = {}): FakeExpense {
  const expense: FakeExpense = {
    id: `exp-${db.expenses.length + 1}`,
    userId: 'user-1',
    amount: 30,
    isRecurring: true,
    recurrenceRule: MONTHLY,
    startDate: new Date(2026, 9, 5),
    nextDueDate: null,
    ...over,
  }
  db.expenses.push(expense)
  return expense
}

function addPayment(expenseId: string, dueDate: Date, paid = false) {
  db.payments.push({
    id: `pay-${++db.seq}`,
    expenseId,
    dueDate,
    amount: 30,
    paid,
    skippedAt: null,
  })
}

const dueDates = (expenseId: string) =>
  db.payments
    .filter((p) => p.expenseId === expenseId)
    .map((p) => p.dueDate.getTime())
    .sort((a, b) => a - b)
    .map((t) => new Date(t))

beforeEach(() => {
  vi.clearAllMocks()
  db.expenses = []
  db.payments = []
  db.seq = 0
  mockPrisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(mockPrisma))
})

describe('ensureRecurringPaymentsForUser', () => {
  it('a skipped (unpaid) month still gets the next payment, and the one after today', async () => {
    const exp = addExpense({ nextDueDate: new Date(2026, 10, 5) })
    addPayment(exp.id, new Date(2026, 10, 5)) // Nov 5, never marked paid

    const created = await ensureRecurringPaymentsForUser('user-1', TODAY)

    expect(created).toBe(2)
    expect(dueDates(exp.id)).toEqual([
      new Date(2026, 10, 5),
      new Date(2026, 11, 5), // this month's bill exists although November is unpaid
      new Date(2027, 0, 5), // and the next one, for "due soon" reminders
    ])
    // The bill is still due from its oldest open payment
    expect(exp.nextDueDate).toEqual(new Date(2026, 10, 5))
    expect(mockPrisma.expense.update).not.toHaveBeenCalled()
  })

  it('creates no duplicates when run again (page load + cron)', async () => {
    const exp = addExpense({ nextDueDate: new Date(2026, 10, 5) })
    addPayment(exp.id, new Date(2026, 10, 5))

    await ensureRecurringPaymentsForUser('user-1', TODAY)
    const again = await ensureRecurringPaymentsForUser('user-1', TODAY)
    const later = await ensureRecurringPaymentsForUser('user-1', new Date(2026, 11, 20))

    expect(again).toBe(0)
    expect(later).toBe(0)
    const dates = dueDates(exp.id).map((d) => d.getTime())
    expect(dates).toHaveLength(3)
    expect(new Set(dates).size).toBe(3)
  })

  it('does nothing (no lock, no write) for a bill that already has its next payment', async () => {
    const exp = addExpense({ nextDueDate: new Date(2027, 0, 5) })
    addPayment(exp.id, new Date(2026, 11, 5), true)
    addPayment(exp.id, new Date(2027, 0, 5))

    expect(await ensureRecurringPaymentsForUser('user-1', TODAY)).toBe(0)
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    expect(mockPrisma.payment.create).not.toHaveBeenCalled()
  })

  it('locks the expense row before reading its schedule', async () => {
    const exp = addExpense()
    addPayment(exp.id, new Date(2026, 10, 5))

    await ensureRecurringPaymentsForUser('user-1', TODAY)

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1)
    expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.payment.findFirst.mock.invocationCallOrder[0]
    )
  })

  it('moves nextDueDate to the first open payment when the last one was paid late', async () => {
    const exp = addExpense({ nextDueDate: new Date(2026, 10, 5) })
    addPayment(exp.id, new Date(2026, 10, 5), true) // paid, but no next payment was made

    await ensureRecurringPaymentsForUser('user-1', TODAY)

    expect(dueDates(exp.id)).toEqual([
      new Date(2026, 10, 5),
      new Date(2026, 11, 5),
      new Date(2027, 0, 5),
    ])
    expect(exp.nextDueDate).toEqual(new Date(2026, 11, 5))
  })

  it('keeps month-end bills on their day (Jan 31 → Feb 28 → Mar 31)', async () => {
    const exp = addExpense({ startDate: new Date(2026, 0, 31) })
    addPayment(exp.id, new Date(2026, 1, 28))

    await ensureRecurringPaymentsForUser('user-1', new Date(2026, 2, 10))

    expect(dueDates(exp.id)).toEqual([new Date(2026, 1, 28), new Date(2026, 2, 31)])
  })

  it('back-fills at most MAX_CATCH_UP occurrences per run, the rest on the next run', async () => {
    const exp = addExpense({ recurrenceRule: 'RRULE:FREQ=DAILY;INTERVAL=1' })
    addPayment(exp.id, new Date(2026, 10, 1)) // 41 days behind

    expect(await ensureRecurringPaymentsForUser('user-1', TODAY)).toBe(MAX_CATCH_UP)
    await ensureRecurringPaymentsForUser('user-1', TODAY)

    const last = dueDates(exp.id).at(-1)!
    expect(last).toEqual(new Date(2026, 11, 13)) // caught up: the day after today
    expect(dueDates(exp.id)).toHaveLength(43)
  })

  it('leaves bills without any payment, and other users, alone', async () => {
    addExpense() // recurring, but never had a due date
    const other = addExpense({ userId: 'user-2' })
    addPayment(other.id, new Date(2026, 10, 5))

    expect(await ensureRecurringPaymentsForUser('user-1', TODAY)).toBe(0)
    expect(dueDates(other.id)).toHaveLength(1)
  })
})

describe('syncExpensePayments', () => {
  it('starts the next occurrence when everything is paid ahead of time', async () => {
    const exp = addExpense({ startDate: new Date(2026, 11, 15), nextDueDate: new Date(2026, 11, 15) })
    addPayment(exp.id, new Date(2026, 11, 15), true) // paid on Dec 12, due Dec 15

    const created = await syncExpensePayments(mockPrisma as never, exp, TODAY)

    expect(created).toBe(1)
    expect(dueDates(exp.id).at(-1)).toEqual(new Date(2027, 0, 15))
    expect(exp.nextDueDate).toEqual(new Date(2027, 0, 15))
  })

  it('moves on after the current occurrence is skipped', async () => {
    const exp = addExpense({ startDate: new Date(2026, 11, 15), nextDueDate: new Date(2026, 11, 15) })
    addPayment(exp.id, new Date(2026, 11, 15))
    db.payments[0].skippedAt = TODAY

    await syncExpensePayments(mockPrisma as never, exp, TODAY)

    expect(exp.nextDueDate).toEqual(new Date(2027, 0, 15))
  })
})

describe('ensureRecurringPaymentsForAllUsers', () => {
  it('fills every user and carries on past one user’s failure', async () => {
    const a = addExpense({ userId: 'user-a' })
    addPayment(a.id, new Date(2026, 10, 5))
    const b = addExpense({ userId: 'user-b' })
    addPayment(b.id, new Date(2026, 10, 5))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPrisma.$transaction.mockRejectedValueOnce(new Error('deadlock'))

    const created = await ensureRecurringPaymentsForAllUsers(TODAY)

    expect(created).toBe(2) // user-a failed, user-b got Dec 5 + Jan 5
    expect(dueDates(b.id)).toHaveLength(3)
  })
})
