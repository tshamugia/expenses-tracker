/**
 * Expense service (userId-first)
 * BUSINESS LOGIC LAYER
 *
 * NOT a Server Action module: every function here trusts the userId it is
 * given. The session-bound wrappers live in lib/actions/expense-actions.ts;
 * the MCP tools call these functions with the token's userId.
 * - Handle business rules and data operations
 * - Transform data for UI consumption
 * - Calculate derived values (stats, status flags)
 * - Call Data Access Layer (lib/db/expense-queries.ts)
 */

import { cache } from 'react'
import type { EntrySource } from '@/types/transaction-types'
import {
  findExpensesByUserId,
  findExpensesWithFilters,
  findExpenseById,
  findExpensesByDateRange,
  findOverdueExpenses,
  findExpenseCategories,
} from '@/lib/db/expense-queries'
import { isOverdue } from '@/lib/utils/date-helpers'
import type {
  DashboardData,
  ExpenseListItem,
  ExpenseFilters,
  ExpenseWithPayments,
  SerializedExpenseWithPayments,
  SerializedExpenseWithRelations,
  CategoryData,
} from '@/types/expense-types'

/**
 * Get dashboard data for a user
 * Business logic: Calculate stats, add status flags, get upcoming expenses, and category breakdown
 */
export const getDashboardData = cache(
  async (userId: string): Promise<DashboardData> => {
    try {
      // Call data access layer - get all expenses for full analytics
      const allExpenses = await findExpensesByUserId(userId)

      // Business logic: Transform to view models with computed fields
      const expenseItems: ExpenseListItem[] = allExpenses.map((expense) => {
        const latestPayment = expense.payments[0]
        const isPaid = latestPayment?.paid ?? false
        const nextDueDate = expense.nextDueDate
        const overdueStatus = isOverdue(nextDueDate)

        return {
          id: expense.id,
          title: expense.title,
          amount: Number(expense.amount),
          currency: expense.currency,
          category: expense.category,
          icon: expense.icon,
          nextDueDate,
          isOverdue: !isPaid && overdueStatus,
          isPaid,
          isRecurring: expense.isRecurring,
          recurrenceRule: expense.recurrenceRule,
          paymentCard: expense.paymentCard
            ? {
                id: expense.paymentCard.id,
                nickname: expense.paymentCard.nickname,
                lastFourDigits: expense.paymentCard.lastFourDigits,
                cardBrand: expense.paymentCard.cardBrand,
                color: expense.paymentCard.color,
              }
            : null,
        }
      })

      // Business logic: Calculate aggregated stats with count
      const stats = expenseItems.reduce(
        (acc, expense) => {
          const amount = expense.amount
          acc.total += amount
          acc.count += 1

          if (expense.isPaid) {
            acc.paid += amount
          } else if (expense.isOverdue) {
            acc.overdue += amount
          } else {
            acc.pending += amount
          }

          return acc
        },
        { total: 0, paid: 0, pending: 0, overdue: 0, count: 0 }
      )

      // Business logic: Filter upcoming expenses (not paid, not overdue, has due date within next 30 days)
      const today = new Date()
      today.setHours(0, 0, 0, 0)
      const thirtyDaysFromNow = new Date(today)
      thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30)

      const upcomingExpenses = expenseItems
        .filter((expense) => {
          if (expense.isPaid || expense.isOverdue || !expense.nextDueDate) return false
          const dueDate = new Date(expense.nextDueDate)
          return dueDate >= today && dueDate <= thirtyDaysFromNow
        })
        .sort((a, b) => {
          const dateA = a.nextDueDate ? new Date(a.nextDueDate).getTime() : 0
          const dateB = b.nextDueDate ? new Date(b.nextDueDate).getTime() : 0
          return dateA - dateB
        })
        .slice(0, 5) // Limit to 5 upcoming expenses

      // Business logic: Calculate category breakdown
      const categoryMap = new Map<string, { amount: number; count: number }>()

      expenseItems.forEach((expense) => {
        const category = expense.category || 'Uncategorized'
        const existing = categoryMap.get(category) || { amount: 0, count: 0 }
        categoryMap.set(category, {
          amount: existing.amount + expense.amount,
          count: existing.count + 1,
        })
      })

      const categoryData: CategoryData[] = Array.from(categoryMap.entries())
        .map(([category, data]) => ({
          category,
          amount: data.amount,
          count: data.count,
        }))
        .sort((a, b) => b.amount - a.amount)

      return {
        expenses: expenseItems.slice(0, 10), // Recent 10 for display
        stats,
        upcomingExpenses,
        categoryData,
      }
    } catch (error) {
      console.error('Error in getDashboardData:', error)
      // Business logic: Return safe fallback
      return {
        expenses: [],
        stats: { total: 0, paid: 0, pending: 0, overdue: 0, count: 0 },
        upcomingExpenses: [],
        categoryData: [],
      }
    }
  }
)

/**
 * Get all expenses for a user with optional filters
 */
export const getUserExpenses = cache(
  async (
    userId: string,
    filters?: ExpenseFilters
  ): Promise<ExpenseWithPayments[]> => {
    try {
      const expenses = await findExpensesWithFilters(userId, filters)
      return expenses
    } catch (error) {
      console.error('Error in getUserExpenses:', error)
      return []
    }
  }
)

/**
 * Get a single expense by ID
 */
export const getExpenseById = cache(
  async (expenseId: string): Promise<ExpenseWithPayments | null> => {
    try {
      const expense = await findExpenseById(expenseId)
      return expense
    } catch (error) {
      console.error('Error in getExpenseById:', error)
      return null
    }
  }
)

/**
 * Get upcoming payments for a user (due within next N days)
 * Business logic: Calculate date range, filter unpaid
 */
export const getUpcomingPayments = cache(
  async (userId: string, daysAhead: number = 7) => {
    try {
      // Business logic: Calculate date range
      const today = new Date()
      today.setHours(0, 0, 0, 0)

      const futureDate = new Date(today)
      futureDate.setDate(futureDate.getDate() + daysAhead)

      // Call data access layer
      const expenses = await findExpensesByDateRange(userId, today, futureDate)

      return expenses
    } catch (error) {
      console.error('Error in getUpcomingPayments:', error)
      return []
    }
  }
)

/**
 * Get overdue expenses for a user
 * Business logic: Filter out paid expenses
 */
export const getOverdueExpenses = cache(async (userId: string) => {
  try {
    // Business logic: Calculate today's date
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    // Call data access layer
    const expenses = await findOverdueExpenses(userId, today)

    // Business logic: Filter out paid expenses
    const overdueExpenses = expenses.filter(
      (expense) => !expense.payments[0]?.paid
    )

    return overdueExpenses
  } catch (error) {
    console.error('Error in getOverdueExpenses:', error)
    return []
  }
})

/**
 * Get expense categories for a user (for filter dropdown)
 * Business logic: Extract and sort unique categories
 */
export const getExpenseCategories = cache(
  async (userId: string): Promise<string[]> => {
    try {
      // Call data access layer - Prisma returns array of {category: string} objects
      const categoryObjects = await findExpenseCategories(userId)

      // Business logic: Extract category strings and sort
      const categories = categoryObjects
        .map((item) => item.category)
        .filter((c): c is string => c !== null)
        .sort()

      return categories
    } catch (error) {
      console.error('Error in getExpenseCategories:', error)
      return []
    }
  }
)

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

export interface ActionResult<T> {
  success: boolean
  data?: T
  error?: string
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
      return { success: false, error: PAYMENT_CARD_NOT_FOUND }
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
      }
    }

    if (!(await ownsPaymentCard(userId, input.paymentCardId))) {
      return { success: false, error: PAYMENT_CARD_NOT_FOUND }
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
      return { success: false, error: 'Expense not found or access denied' }
    }

    // Only a recurring bill has a "next time" to move on to; a one-off bill is
    // deleted instead
    if (!expense.isRecurring) {
      return { success: false, error: 'Only a recurring payment can be skipped' }
    }

    const payment = await prisma.payment.findFirst({
      where: openPaymentWhere(expenseId),
      orderBy: { dueDate: 'asc' },
    })

    if (!payment) {
      return { success: false, error: 'No unpaid payment found' }
    }

    // Claimed conditionally, so a payment paid or skipped meanwhile (double
    // click, another tab) is not touched twice
    const { count } = await prisma.payment.updateMany({
      where: { id: payment.id, paid: false, skippedAt: null },
      data: { skippedAt: new Date() },
    })

    if (count === 0) {
      return { success: false, error: 'This payment is already paid or skipped' }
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
    }
  }
}
