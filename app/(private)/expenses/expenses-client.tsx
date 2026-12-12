'use client'

/**
 * Client Component for Expenses Management
 * - Uses Zustand for client-side state
 * - Calls Server Actions for mutations
 * - Implements optimistic updates
 * - Framer Motion animations
 */

import { useEffect, useTransition } from 'react'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import { useExpenseStore } from '@/lib/stores/expense-store'
import { ExpensesPage as ExpensesUI } from '@/components/expenses/expenses-page'
import type { ExpenseFormData } from '@/components/expenses/expense-form'
import type { ExpenseListItem, SerializedExpenseWithRelations } from '@/types/expense-types'
import type { SerializedCategory } from '@/types/category-types'
import type { Currency } from '@/types/settings-types'
import {
  createExpense,
  updateExpense,
  deleteExpense,
  markExpensePaid,
  skipExpensePayment,
} from '@/lib/actions/expense-actions'
import {
  buildRecurrenceRule,
  isOverdue as isPastDueDay,
  type RecurrenceFrequency,
} from '@/lib/utils/date-helpers'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'

interface ExpensesClientProps {
  initialExpenses: SerializedExpenseWithRelations[]
  categories: SerializedCategory[]
  error: string | null
  userId: string
  defaultCurrency: Currency
  currencyRates: {
    usd: { code: string; rate: number } | null
    eur: { code: string; rate: number } | null
    date: string | null
  }
}

// Transform Prisma expense to UI expense
export function transformExpense(expense: SerializedExpenseWithRelations): ExpenseListItem {
  const latestPayment = expense.payments?.[0]
  const nextDueDate = expense.nextDueDate
  const isPaid = latestPayment?.paid ?? false
  // Day-granular: a payment due today is not overdue (the due date is stored as
  // midnight UTC, which is already 04:00 in Tbilisi)
  const isOverdue = !isPaid && isPastDueDay(nextDueDate)
  // Open payments due by today (missed months show as "2 due")
  const now = new Date()
  const dueCount = (expense.payments ?? []).filter(
    (p) => !p.paid && !p.skippedAt && !isAfterToday(p.dueDate, now)
  ).length

  return {
    id: expense.id,
    title: expense.title,
    amount: expense.amount, // Already serialized as number
    currency: expense.currency,
    category: expense.category || null,
    icon: expense.icon ?? null,
    isRecurring: expense.isRecurring,
    recurrenceRule: expense.recurrenceRule ?? null,
    description: expense.description ?? null,
    nextDueDate: nextDueDate || null,
    isPaid,
    isOverdue,
    dueCount,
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
}

/** The due date's calendar day is after today's. */
function isAfterToday(date: Date | string, now: Date): boolean {
  const end = new Date(now)
  end.setHours(23, 59, 59, 999)
  return new Date(date) > end
}

// Convert the form's recurrence option into the fields the server action expects
function resolveRecurrence(recurrence: ExpenseFormData['recurrence']): {
  isRecurring: boolean
  recurrenceRule?: string
} {
  if (!recurrence || recurrence === 'none') {
    return { isRecurring: false }
  }
  return {
    isRecurring: true,
    recurrenceRule: buildRecurrenceRule(recurrence as RecurrenceFrequency),
  }
}

export function ExpensesClient({ initialExpenses, categories, error, userId, defaultCurrency, currencyRates }: ExpensesClientProps) {
  const {
    expenses,
    setExpenses,
    optimisticAdd,
    optimisticUpdate,
    optimisticRemove,
    optimisticMarkPaid,
  } = useExpenseStore()

  const [, startTransition] = useTransition()
  const runOnce = useSingleFlight()
  const t = useTranslations('FixedExpenses')

  // Initialize store with server data
  useEffect(() => {
    const transformed = initialExpenses.map(transformExpense)
    setExpenses(transformed)
  }, [initialExpenses, setExpenses])

  // Show error if initial fetch failed
  useEffect(() => {
    if (error) {
      toast.error('Failed to load expenses', {
        description: error,
      })
    }
  }, [error])

  /**
   * CREATE: Add new expense with optimistic update
   */
  const handleCreateExpense = async (data: ExpenseFormData) => {
    try {
      const { isRecurring, recurrenceRule } = resolveRecurrence(data.recurrence)

      // Create optimistic expense
      const optimisticExpense: ExpenseListItem = {
        id: `temp-${Date.now()}`,
        title: data.title,
        amount: data.amount,
        currency: data.currency || defaultCurrency,
        category: data.category,
        icon: data.icon ?? null,
        isRecurring,
        recurrenceRule: recurrenceRule ?? null,
        description: data.notes || null,
        nextDueDate: new Date(data.date),
        isPaid: false,
        isOverdue: false,
        paymentCard: null,
      }

      // Optimistic update
      optimisticAdd(optimisticExpense)

      // Call Server Action
      startTransition(async () => {
        const result = await createExpense({
          title: data.title,
          amount: data.amount,
          currency: data.currency,
          category: data.category,
          icon: data.icon ?? null,
          description: data.notes,
          paymentCardId: data.paymentCardId === 'none' ? undefined : data.paymentCardId,
          nextDueDate: new Date(data.date),
          isRecurring,
          recurrenceRule,
        })

        if (result.success && result.data) {
          // Replace optimistic with real data
          const realExpense = transformExpense({
            ...result.data,
            payments: [],
          })
          
          optimisticRemove(optimisticExpense.id)
          optimisticAdd(realExpense)

          toast.success('Expense created successfully!')
        } else {
          // Rollback optimistic update
          optimisticRemove(optimisticExpense.id)
          toast.error('Failed to create expense', {
            description: result.error || 'Unknown error',
          })
        }
      })
    } catch (err) {
      console.error('Error creating expense:', err)
      toast.error('Failed to create expense')
    }
  }

  /**
   * UPDATE: Edit existing expense with optimistic update
   */
  const handleUpdateExpense = async (id: string, data: ExpenseFormData) => {
    try {
      // Store original for rollback
      const original = expenses.find((e) => e.id === id)
      if (!original) return

      const { isRecurring, recurrenceRule } = resolveRecurrence(data.recurrence)

      // Optimistic update
      optimisticUpdate(id, {
        title: data.title,
        amount: data.amount,
        currency: data.currency || original.currency,
        category: data.category,
        icon: data.icon ?? null,
        isRecurring,
        recurrenceRule: recurrenceRule ?? null,
        description: data.notes || null,
        nextDueDate: new Date(data.date),
      })

      // Call Server Action
      startTransition(async () => {
        const result = await updateExpense(id, {
          title: data.title,
          amount: data.amount,
          currency: data.currency,
          category: data.category,
          icon: data.icon ?? null,
          description: data.notes,
          // null unlinks the card; undefined would keep the old one
          paymentCardId: data.paymentCardId === 'none' ? null : data.paymentCardId,
          nextDueDate: new Date(data.date),
          isRecurring,
          recurrenceRule,
        })

        if (result.success && result.data) {
          // Confirm with real data
          const realExpense = transformExpense({
            ...result.data,
            payments: [],
          })
          
          optimisticUpdate(id, realExpense)
          toast.success('Expense updated successfully!')
        } else {
          // Rollback optimistic update
          optimisticUpdate(id, original)
          toast.error('Failed to update expense', {
            description: result.error || 'Unknown error',
          })
        }
      })
    } catch (err) {
      console.error('Error updating expense:', err)
      toast.error('Failed to update expense')
    }
  }

  /**
   * DELETE: Remove expense with optimistic update and animation
   */
  const handleDeleteExpense = async (id: string) => {
    try {
      // Store original for rollback
      const original = expenses.find((e) => e.id === id)
      if (!original) return

      // Optimistic remove (with animation)
      optimisticRemove(id)

      // Call Server Action
      startTransition(async () => {
        const result = await deleteExpense(id)

        if (result.success) {
          toast.success('Expense deleted successfully!')
        } else {
          // Rollback optimistic update
          optimisticAdd(original)
          toast.error('Failed to delete expense', {
            description: result.error || 'Unknown error',
          })
        }
      })
    } catch (err) {
      console.error('Error deleting expense:', err)
      toast.error('Failed to delete expense')
    }
  }

  /**
   * MARK PAID: Update payment status with optimistic update
   */
  const handleMarkPaidExpense = (id: string) =>
    // One request per expense at a time: a double-click would otherwise send a
    // second request whose "already paid" answer rolls back the first's
    // optimistic update.
    runOnce(async () => {
      try {
        // Store original for rollback
        const original = expenses.find((e) => e.id === id)
        if (!original) return

        // Optimistic update
        optimisticMarkPaid(id)

        // Call Server Action
        const result = await markExpensePaid(id)

        if (result.success) {
          toast.success('Marked as paid!')
        } else {
          // Rollback optimistic update
          optimisticUpdate(id, original)
          toast.error('Failed to mark as paid', {
            description: result.error || 'Unknown error',
          })
        }
      } catch (err) {
        console.error('Error marking expense as paid:', err)
        toast.error('Failed to mark as paid')
      }
    }, `mark-paid:${id}`)

  /**
   * SKIP: the current occurrence of a recurring bill is not due this time
   */
  const handleSkipExpense = (id: string) =>
    runOnce(async () => {
      try {
        const result = await skipExpensePayment(id)
        if (result.success && result.data) {
          const next = transformExpense({ ...result.data, paymentCard: null })
          optimisticUpdate(id, {
            nextDueDate: next.nextDueDate,
            isPaid: next.isPaid,
            isOverdue: next.isOverdue,
            dueCount: next.dueCount,
          })
          toast.success(t('skipped'))
        } else {
          toast.error(t('skipFailed'), { description: result.error })
        }
      } catch (err) {
        console.error('Error skipping payment:', err)
        toast.error(t('skipFailed'))
      }
    }, `skip:${id}`)

  return (
    <ExpensesUI
      initialExpenses={expenses}
      categories={categories}
      onCreateExpense={handleCreateExpense}
      onUpdateExpense={handleUpdateExpense}
      onDeleteExpense={handleDeleteExpense}
      onMarkPaidExpense={handleMarkPaidExpense}
      onSkipExpense={handleSkipExpense}
      userId={userId}
      defaultCurrency={defaultCurrency}
      currencyRates={currencyRates}
    />
  )
}
