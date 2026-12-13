/**
 * Expense service (userId-first)
 * BUSINESS LOGIC LAYER
 *
 * NOT a Server Action module: every function here trusts the userId it is
 * given. The session-bound wrappers live in lib/actions/expense-actions.ts;
 * the MCP tools call these functions with the token's userId.
 * - Handle business rules and data operations
 * - Transform data for UI consumption
 */

import type { ActionMessageKey } from '@/i18n/action-messages'
import type { EntrySource } from '@/types/transaction-types'
import type {
  SerializedExpenseWithPayments,
  SerializedExpenseWithRelations,
} from '@/types/expense-types'

// CRUD Operations with Prisma
import { revalidatePath } from 'next/cache'
import prisma from '@/lib/db/prisma'
import { notifyPastOrOverdueExpense } from '@/lib/services/notification-service'
import { getDefaultCurrency } from '@/lib/services/spend-status-service'
import {
  ensureRecurringPaymentsForUser,
  openPaymentWhere,
  syncExpensePayments,
} from '@/lib/services/recurring-payments'

/**
 * Create a new expense
 * Business logic: Validate input, create expense and initial payment
 */

export interface CreateExpenseInput {
  title: string
  amount: number
  currency?: string
  description?: string
  category?: string
  icon?: string | null
  paymentCardId?: string
  isRecurring?: boolean
  recurrenceRule?: string
  startDate?: Date
  nextDueDate?: Date
}

export interface UpdateExpenseInput {
  title?: string
  amount?: number
  currency?: string
  description?: string
  category?: string
  icon?: string | null
  /** undefined = leave the linked card unchanged, null (or '') = unlink it */
  paymentCardId?: string | null
  isRecurring?: boolean
  recurrenceRule?: string
  startDate?: Date
  nextDueDate?: Date
}

/**
 * `error` is English (what the MCP tools return); `code` optionally names the
 * ActionMessages key so the Server Action can show it in the user's language.
 */
export interface ActionResult<T> {
  success: boolean
  data?: T
  error?: string
  code?: ActionMessageKey
  values?: Record<string, string | number>
}

/**
 * A payment card may only be linked to an expense by the card's owner.
 * Returns true when no card is given.
 */
async function ownsPaymentCard(
  userId: string,
  paymentCardId: string | null | undefined
): Promise<boolean> {
  if (!paymentCardId) return true
  const card = await prisma.paymentCard.findFirst({
    where: { id: paymentCardId, userId },
    select: { id: true },
  })
  return card !== null
}

const PAYMENT_CARD_NOT_FOUND = 'Payment card not found or access denied'

/** Same calendar day (UTC), ignoring the time of day the form or MCP sent. */
function isSameDay(a: Date | null | undefined, b: Date): boolean {
  return !!a && a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10)
}

export async function createExpenseForUser(
  userId: string,
  input: CreateExpenseInput
): Promise<ActionResult<SerializedExpenseWithPayments>> {
  try {
    if (!(await ownsPaymentCard(userId, input.paymentCardId))) {
      return { success: false, error: PAYMENT_CARD_NOT_FOUND, code: 'cardNotFound' }
    }

    // No currency given → the user's default currency (Settings)
    const currency = input.currency || (await getDefaultCurrency(userId))

    // Business logic: Create expense with Prisma
    const expense = await prisma.expense.create({
      data: {
        userId,
        title: input.title,
        amount: input.amount,
        currency,
        description: input.description,
        category: input.category,
        icon: input.icon ?? null,
        paymentCardId: input.paymentCardId || null,
        isRecurring: input.isRecurring || false,
        recurrenceRule: input.recurrenceRule,
        // The first due date anchors the schedule's day of month (see getNextDueDate)
        startDate: input.startDate ?? input.nextDueDate,
        nextDueDate: input.nextDueDate,
      },
    })

    // Business logic: Create initial payment if nextDueDate is provided
    if (input.nextDueDate) {
      const payment = await prisma.payment.create({
        data: {
          expenseId: expense.id,
          dueDate: input.nextDueDate,
          amount: input.amount,
          paid: false,
        },
      })

      // Check if the expense is past due or due today and send immediate notification
      const now = new Date()
      now.setHours(0, 0, 0, 0)
      const dueDate = new Date(input.nextDueDate)
      dueDate.setHours(0, 0, 0, 0)

      if (dueDate <= now) {
        // Expense is overdue or due today - send instant notification
        await notifyPastOrOverdueExpense(
          userId,
          input.title,
          input.nextDueDate,
          input.amount,
          currency,
          payment.id,
          expense.id
        )
      }
    }

    // Fetch expense with payments after creating payment
    const expenseWithPayments = await prisma.expense.findUnique({
      where: { id: expense.id },
      include: {
        payments: {
          orderBy: {
            dueDate: 'desc',
          },
        },
      },
    })

    // Revalidate pages to show new data
    revalidatePath('/expenses')
    revalidatePath('/dashboard')
    revalidatePath('/notifications') // Revalidate notifications page to show new notification

    // Serialize for client
    const serialized: SerializedExpenseWithPayments = {
      ...expenseWithPayments!,
      amount: Number(expenseWithPayments!.amount),
      payments: expenseWithPayments!.payments.map((p) => ({ ...p, amount: Number(p.amount) })),
    }

    return { success: true, data: serialized }
  } catch (error) {
    console.error('Error creating expense:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to create expense',
      code: 'expenseCreateFailed',
    }
  }
}

/**
 * Update an existing expense
 * Business logic: Validate ownership, update expense data
 */
export async function updateExpenseForUser(
  userId: string,
  id: string,
  input: UpdateExpenseInput
): Promise<ActionResult<SerializedExpenseWithPayments>> {
  try {
    // SECURITY: Verify expense belongs to user before updating
    const existingExpense = await prisma.expense.findFirst({
      where: {
        id,
        userId: userId, // Ensure user owns this expense
      },
    })

    if (!existingExpense) {
      return {
        success: false,
        error: 'Expense not found or access denied',
        code: 'expenseNotFound',
      }
    }

    if (!(await ownsPaymentCard(userId, input.paymentCardId))) {
      return { success: false, error: PAYMENT_CARD_NOT_FOUND, code: 'cardNotFound' }
    }

    // The current (earliest unpaid) Payment drives reminders and the amount
    // recorded when the bill is paid, so it must follow the expense's new
    // due date / amount.
    const dueDateChanged =
      input.nextDueDate !== undefined &&
      !isSameDay(existingExpense.nextDueDate, input.nextDueDate)
    const pendingPayment =
      input.amount !== undefined || input.nextDueDate !== undefined
        ? await prisma.payment.findFirst({
            where: openPaymentWhere(id),
            orderBy: { dueDate: 'asc' },
          })
        : null

    const paymentWrite = pendingPayment
      ? prisma.payment.update({
          where: { id: pendingPayment.id },
          data: {
            amount: input.amount,
            dueDate: input.nextDueDate,
            // A snooze was for the old date; drop it when the date moves
            ...(dueDateChanged ? { snoozedUntil: null } : {}),
          },
        })
      : input.nextDueDate !== undefined
        ? // No open payment yet (e.g. the bill had no due date): start one
          prisma.payment.create({
            data: {
              expenseId: id,
              dueDate: input.nextDueDate,
              amount: input.amount ?? existingExpense.amount,
              paid: false,
            },
          })
        : null

    // Business logic: Update expense with Prisma
    const expenseWrite = prisma.expense.update({
      where: { id },
      data: {
        title: input.title,
        amount: input.amount,
        currency: input.currency,
        description: input.description,
        category: input.category,
        // undefined = leave unchanged, null = clear the icon
        icon: input.icon,
        // undefined = leave the linked card unchanged, null/'' = unlink it
        paymentCardId:
          input.paymentCardId === undefined ? undefined : input.paymentCardId || null,
        isRecurring: input.isRecurring,
        // Clear the stored rule when recurrence is explicitly turned off
        recurrenceRule:
          input.isRecurring === false ? null : input.recurrenceRule,
        // A new due date re-anchors the schedule's day of month
        startDate: input.startDate ?? (dueDateChanged ? input.nextDueDate : undefined),
        nextDueDate: input.nextDueDate,
      },
      include: {
        payments: true,
      },
    })

    // A new due date restarts a recurring schedule from that date, and turning
    // recurrence off ends it: the other open occurrences were generated for
    // the old schedule and are dropped (paid and skipped ones stay); the next
    // page load / cron fills the schedule again.
    const staleOccurrences =
      pendingPayment &&
      existingExpense.isRecurring &&
      (dueDateChanged || input.isRecurring === false)
        ? prisma.payment.deleteMany({
            where: { ...openPaymentWhere(id), id: { not: pendingPayment.id } },
          })
        : null

    // Expense and its current Payment change together or not at all; the
    // payment write goes first so the returned expense includes it.
    const expense = paymentWrite
      ? staleOccurrences
        ? (await prisma.$transaction([staleOccurrences, paymentWrite, expenseWrite]))[2]
        : (await prisma.$transaction([paymentWrite, expenseWrite]))[1]
      : await expenseWrite

    // Revalidate pages
    revalidatePath('/expenses')
    revalidatePath('/dashboard')

    // Serialize for client
    const serialized: SerializedExpenseWithPayments = {
      ...expense,
      amount: Number(expense.amount),
      payments: expense.payments.map((p) => ({ ...p, amount: Number(p.amount) })),
    }

    return { success: true, data: serialized }
  } catch (error) {
    console.error('Error updating expense:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to update expense',
      code: 'expenseUpdateFailed',
    }
  }
}

/**
 * Delete an expense
 * Business logic: Validate ownership, cascade delete payments
 */
export async function deleteExpenseForUser(
  userId: string,
  id: string
): Promise<ActionResult<void>> {
  try {
    // SECURITY: Verify expense belongs to user before deleting
    const existingExpense = await prisma.expense.findFirst({
      where: {
        id,
        userId: userId, // Ensure user owns this expense
      },
    })

    if (!existingExpense) {
      return {
        success: false,
        error: 'Expense not found or access denied',
        code: 'expenseNotFound',
      }
    }

    // Business logic: Delete expense with Prisma (cascade deletes payments)
    await prisma.expense.delete({
      where: { id },
    })

    // Revalidate pages
    revalidatePath('/expenses')
    revalidatePath('/dashboard')

    return { success: true }
  } catch (error) {
    console.error('Error deleting expense:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to delete expense',
      code: 'expenseDeleteFailed',
    }
  }
}

/**
 * Mark an expense payment as paid
 * Business logic: Find latest unpaid payment and mark it as paid
 */
export async function markExpensePaidForUser(
  userId: string,
  expenseId: string,
  entrySource: EntrySource = 'MANUAL'
): Promise<ActionResult<SerializedExpenseWithPayments>> {
  try {
    // SECURITY: Verify expense belongs to user
    const expense = await prisma.expense.findFirst({
      where: {
        id: expenseId,
        userId: userId, // Ensure user owns this expense
      },
    })

    if (!expense) {
      return {
        success: false,
        error: 'Expense not found or access denied',
        code: 'expenseNotFound',
      }
    }

    // Business logic: Find the earliest open (unpaid, not skipped) payment
    const payment = await prisma.payment.findFirst({
      where: openPaymentWhere(expenseId),
      orderBy: {
        dueDate: 'asc',
      },
    })

    if (!payment) {
      return {
        success: false,
        error: 'No unpaid payment found',
        code: 'noUnpaidPayment',
      }
    }

    // Resolve the ledger category by the expense's category name (may be null)
    const ledgerCategory = expense.category
      ? await prisma.category.findFirst({
          where: { userId, categoryName: expense.category },
          select: { id: true },
        })
      : null

    // Mark payment as paid AND mirror it into the unified Transaction ledger
    // atomically — either both records are written or neither (Phase 1 §5).
    // The paid flag is claimed with a conditional update inside the
    // transaction, so a double-click (two requests that both read the payment
    // as unpaid) writes one ledger entry, not two.
    const claimed = await prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { id: payment.id, paid: false, skippedAt: null },
        data: {
          paid: true,
          paidAt: new Date(),
        },
      })
      if (count === 0) return false
      await tx.transaction.create({
        data: {
          userId,
          type: 'EXPENSE',
          amount: payment.amount,
          currency: expense.currency,
          date: new Date(),
          categoryId: ledgerCategory?.id ?? null,
          expenseId: expense.id,
          description: expense.title,
          entrySource,
        },
      })
      return true
    })

    if (!claimed) {
      return {
        success: false,
        error: 'This payment is already paid',
        code: 'paymentAlreadyPaid',
      }
    }

    // Business logic: For recurring expenses, keep the schedule filled: the
    // next occurrence (and any month that came due meanwhile) gets its Payment
    // and the expense's nextDueDate moves to the earliest open one.
    if (expense.isRecurring) {
      await prisma.$transaction((tx) => syncExpensePayments(tx, expense))
    }

    // Fetch updated expense
    const expenseWithPayments = await prisma.expense.findUnique({
      where: { id: expenseId },
      include: {
        payments: true,
      },
    })

    // Revalidate pages
    revalidatePath('/expenses')
    revalidatePath('/dashboard')

    // Serialize for client
    const serialized: SerializedExpenseWithPayments = {
      ...expenseWithPayments!,
      amount: Number(expenseWithPayments!.amount),
      payments: expenseWithPayments!.payments.map((p) => ({ ...p, amount: Number(p.amount) })),
    }

    return { success: true, data: serialized }
  } catch (error) {
    console.error('Error marking expense as paid:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to mark expense as paid',
      code: 'markPaidFailed',
    }
  }
}

/**
 * Skip the current occurrence of a recurring bill ("not this month").
 * Business logic: the earliest open Payment is marked skipped (not paid, so no
 * ledger entry), and the schedule moves on to the next occurrence.
 */
export async function skipExpensePaymentForUser(
  userId: string,
  expenseId: string
): Promise<ActionResult<SerializedExpenseWithPayments>> {
  try {
    // SECURITY: Verify expense belongs to user
    const expense = await prisma.expense.findFirst({
      where: { id: expenseId, userId },
    })

    if (!expense) {
      return { success: false, error: 'Expense not found or access denied', code: 'expenseNotFound' }
    }

    // Only a recurring bill has a "next time" to move on to; a one-off bill is
    // deleted instead
    if (!expense.isRecurring) {
      return { success: false, error: 'Only a recurring payment can be skipped', code: 'onlyRecurringSkippable' }
    }

    const payment = await prisma.payment.findFirst({
      where: openPaymentWhere(expenseId),
      orderBy: { dueDate: 'asc' },
    })

    if (!payment) {
      return { success: false, error: 'No unpaid payment found', code: 'noUnpaidPayment' }
    }

    // Claimed conditionally, so a payment paid or skipped meanwhile (double
    // click, another tab) is not touched twice
    const { count } = await prisma.payment.updateMany({
      where: { id: payment.id, paid: false, skippedAt: null },
      data: { skippedAt: new Date() },
    })

    if (count === 0) {
      return { success: false, error: 'This payment is already paid or skipped', code: 'paymentAlreadyPaidOrSkipped' }
    }

    // Next occurrence (created if missing) becomes the expense's due date
    await prisma.$transaction((tx) => syncExpensePayments(tx, expense))

    const expenseWithPayments = await prisma.expense.findUnique({
      where: { id: expenseId },
      include: { payments: { orderBy: { dueDate: 'desc' } } },
    })

    revalidatePath('/expenses')
    revalidatePath('/dashboard')

    const serialized: SerializedExpenseWithPayments = {
      ...expenseWithPayments!,
      amount: Number(expenseWithPayments!.amount),
      payments: expenseWithPayments!.payments.map((p) => ({ ...p, amount: Number(p.amount) })),
    }

    return { success: true, data: serialized }
  } catch (error) {
    console.error('Error skipping expense payment:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to skip the payment',
      code: 'skipPaymentFailed',
    }
  }
}

/**
 * Get all expenses for a user (for the expenses page)
 * Business logic: Fetch with payments, transform to ExpenseWithPayments[]
 */
export async function getExpensesForUser(
  userId: string
): Promise<ActionResult<SerializedExpenseWithRelations[]>> {
  // Give every recurring bill its due and next Payment, paid or not, before
  // the Fixed tab reads them. A failure here must not hide the list.
  try {
    await ensureRecurringPaymentsForUser(userId)
  } catch (error) {
    console.error('Error filling recurring payments:', error)
  }

  try {
    const expenses = await prisma.expense.findMany({
      where: { userId },
      include: {
        payments: {
          orderBy: {
            dueDate: 'desc',
          },
        },
        paymentCard: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    })

    // Convert Decimal to number for client components
    const serializedExpenses: SerializedExpenseWithRelations[] = expenses.map((expense) => ({
      ...expense,
      amount: Number(expense.amount),
      payments: expense.payments.map((payment) => ({
        ...payment,
        amount: Number(payment.amount),
      })),
    }))

    return { success: true, data: serializedExpenses }
  } catch (error) {
    console.error('Error fetching expenses:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to fetch expenses',
      code: 'expensesLoadFailed',
    }
  }
}
