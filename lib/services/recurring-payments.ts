/**
 * Recurring bill schedule (issue #51), userId-first.
 *
 * NOT a Server Action module: every function here trusts the userId it is
 * given. Session wrappers live in lib/actions/expense-actions.ts; the daily
 * cron calls the all-users variant.
 *
 * A recurring Expense used to get its next Payment only when the current one
 * was marked paid, so a month the user never marked produced no Payment at
 * all (no reminder, nothing on the Fixed tab). This module keeps the schedule
 * filled regardless of what was paid:
 *
 * - every occurrence due up to today exists as a Payment (missed months are
 *   back-filled, at most MAX_CATCH_UP per expense per run, the rest next run);
 * - the next occurrence after today exists too, so "due soon" reminders work;
 * - when nothing is open any more (e.g. the bill was paid or skipped early),
 *   the next occurrence is created, as marking a bill paid always did.
 *
 * It only ever creates Payments; paying (and the ledger entry that goes with
 * it) stays with markExpensePaidForUser. Runs are idempotent: the expense row
 * is locked while its schedule is read and extended, so concurrent runs (page
 * load, cron, mark paid) cannot create the same occurrence twice.
 */

import type { Prisma } from '@prisma/client'
import prisma from '@/lib/db/prisma'
import { endOfDay, getNextDueDate } from '@/lib/utils/date-helpers'

/** Most occurrences back-filled for one expense in one run. */
export const MAX_CATCH_UP = 24

/** A Payment that still waits for the user: neither paid nor skipped. */
export function openPaymentWhere(expenseId: string): Prisma.PaymentWhereInput {
  return { expenseId, paid: false, skippedAt: null }
}

type Db = Prisma.TransactionClient

export interface RecurringExpenseRef {
  id: string
  amount: Prisma.Decimal | number
  recurrenceRule: string | null
  startDate: Date | null
  nextDueDate: Date | null
}

const RECURRING_SELECT = {
  id: true,
  amount: true,
  recurrenceRule: true,
  startDate: true,
  nextDueDate: true,
} as const

/**
 * Fill one recurring expense's schedule. Must run inside a transaction: it
 * locks the expense row first. Returns the number of Payments created.
 */
export async function syncExpensePayments(
  tx: Db,
  expense: RecurringExpenseRef,
  now: Date = new Date()
): Promise<number> {
  await tx.$queryRaw`SELECT id FROM "Expense" WHERE id = ${expense.id}::uuid FOR UPDATE`

  const latest = await tx.payment.findFirst({
    where: { expenseId: expense.id },
    orderBy: { dueDate: 'desc' },
    select: { dueDate: true },
  })
  // No schedule yet (the bill never had a due date): nothing to extend
  if (!latest) return 0

  // Keep month-end bills on their original day (Jan 31 → Feb 28 → Mar 31)
  const anchorDay = expense.startDate?.getDate()
  const nextAfter = (date: Date): Date | null => {
    const next = getNextDueDate(date, expense.recurrenceRule, anchorDay)
    return next && next > date ? next : null
  }
  const createAt = (dueDate: Date) =>
    tx.payment.create({
      data: { expenseId: expense.id, dueDate, amount: expense.amount, paid: false },
    })

  const horizon = endOfDay(now)
  let cursor = latest.dueDate
  let created = 0

  // Every occurrence due up to today, then the first one after today
  while (cursor <= horizon && created < MAX_CATCH_UP) {
    const next = nextAfter(cursor)
    if (!next) break
    await createAt(next)
    cursor = next
    created++
  }

  let open = await tx.payment.findFirst({
    where: openPaymentWhere(expense.id),
    orderBy: { dueDate: 'asc' },
    select: { dueDate: true },
  })
  // Everything is paid or skipped (e.g. paid ahead of time): start the next one
  if (!open) {
    const next = nextAfter(cursor)
    if (next) {
      await createAt(next)
      created++
      open = { dueDate: next }
    }
  }

  // The expense's due date is its earliest open occurrence
  if (open && expense.nextDueDate?.getTime() !== open.dueDate.getTime()) {
    await tx.expense.update({
      where: { id: expense.id },
      data: { nextDueDate: open.dueDate },
    })
  }

  return created
}

/**
 * Fill the schedule of every recurring bill of one user. Cheap when nothing is
 * missing: one read, and writes only for bills whose latest Payment is due.
 */
export async function ensureRecurringPaymentsForUser(
  userId: string,
  now: Date = new Date()
): Promise<number> {
  const horizon = endOfDay(now)
  const expenses = await prisma.expense.findMany({
    where: { userId, isRecurring: true, recurrenceRule: { not: null } },
    select: {
      ...RECURRING_SELECT,
      payments: { orderBy: { dueDate: 'desc' }, take: 1, select: { dueDate: true } },
    },
  })

  let created = 0
  for (const expense of expenses) {
    const latest = expense.payments[0]
    // Already has an occurrence after today, or no schedule at all
    if (!latest || latest.dueDate > horizon) continue
    created += await prisma.$transaction((tx) => syncExpensePayments(tx, expense, now))
  }
  return created
}

/** Daily cron: fill the schedules of all users' recurring bills. */
export async function ensureRecurringPaymentsForAllUsers(
  now: Date = new Date()
): Promise<number> {
  const owners = await prisma.expense.findMany({
    where: { isRecurring: true, recurrenceRule: { not: null } },
    select: { userId: true },
    distinct: ['userId'],
  })

  let created = 0
  for (const { userId } of owners) {
    try {
      created += await ensureRecurringPaymentsForUser(userId, now)
    } catch (error) {
      // One user's failure must not stop the others
      console.error(`Error filling recurring payments for user ${userId}:`, error)
    }
  }
  return created
}
