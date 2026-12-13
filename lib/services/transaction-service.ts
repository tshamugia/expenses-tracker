/**
 * Ledger transactions — userId-first update/delete (no session, no
 * revalidation). Shared by the transaction Server Actions and the MCP tools.
 * Quick-add lives in lib/services/quick-add.ts, income facts in income-service.
 */

import prisma from '@/lib/db/prisma'
import { roundMoney } from '@/lib/services/amortization'
import { ACCRUAL_KEY_PREFIX } from '@/lib/services/income-accrual'
import { fail, ok, type Outcome } from '@/lib/services/outcome'
import { regenerateCurrentPlan } from '@/lib/services/plan-generation'
import { SUPPORTED_CURRENCIES } from '@/lib/services/quick-add'
import type { SerializedTransaction, UpdateTransactionInput } from '@/types/transaction-types'

export function serializeTransaction(transaction: {
  amount: unknown
  [key: string]: unknown
}): SerializedTransaction {
  return {
    ...transaction,
    amount: Number(transaction.amount),
  } as SerializedTransaction
}

/** Update a transaction (amount, currency, date, category, description). */
export async function updateTransactionForUser(
  userId: string,
  id: string,
  input: UpdateTransactionInput
): Promise<Outcome<SerializedTransaction>> {
  // SECURITY: verify ownership
  const existing = await prisma.transaction.findFirst({ where: { id, userId } })
  if (!existing) return fail('Transaction not found or access denied', 'transactionNotFound')

  if (input.amount !== undefined && (!Number.isFinite(input.amount) || input.amount <= 0)) {
    return fail('Amount must be greater than zero', 'amountPositive')
  }
  if (
    input.currency !== undefined &&
    !(SUPPORTED_CURRENCIES as readonly string[]).includes(input.currency)
  ) {
    return fail('Unsupported currency', 'unsupportedCurrency')
  }
  if (input.date !== undefined && isNaN(input.date.getTime())) {
    return fail('Invalid date', 'invalidDate')
  }

  if (input.categoryId) {
    const category = await prisma.category.findFirst({
      where: { id: input.categoryId, userId },
    })
    if (!category) return fail('Category not found or access denied', 'categoryNotFound')
  }

  const transaction = await prisma.transaction.update({
    where: { id },
    data: {
      amount: input.amount,
      currency: input.currency,
      date: input.date,
      categoryId: input.categoryId,
      description: input.description,
    },
  })

  return ok(serializeTransaction(transaction))
}

/**
 * Delete a transaction together with what it settled, atomically:
 * - a debt installment paid by it goes back to unpaid (a paid-off debt
 *   becomes active again);
 * - a goal contribution or withdrawal booked with it is removed (an achieved
 *   goal that drops below its target is re-opened). A contribution that later
 *   withdrawals depend on cannot be deleted — the saved total would go negative;
 * - a stable-income auto-accrual is remembered as skipped, so the daily
 *   accrual does not book the same month again.
 */
export async function deleteTransactionForUser(userId: string, id: string): Promise<Outcome<void>> {
  // SECURITY: verify ownership
  const existing = await prisma.transaction.findFirst({ where: { id, userId } })
  if (!existing) return fail('Transaction not found or access denied', 'transactionNotFound')

  const [scheduleItems, contributions] = await Promise.all([
    prisma.debtScheduleItem.findMany({
      where: { transactionId: id, debt: { userId } },
      select: { id: true, debtId: true, debt: { select: { status: true } } },
    }),
    prisma.goalContribution.findMany({
      where: { transactionId: id, goal: { userId } },
      select: {
        id: true,
        goalId: true,
        amount: true,
        goal: { select: { status: true, targetAmount: true } },
      },
    }),
  ])

  // Goals whose saved total changes: refuse a delete that would leave less
  // than nothing saved; re-open an achieved goal that drops below its target.
  const reopenGoalIds: string[] = []
  for (const goalId of new Set(contributions.map((c) => c.goalId))) {
    const removed = roundMoney(
      contributions.filter((c) => c.goalId === goalId).reduce((sum, c) => sum + Number(c.amount), 0)
    )
    const agg = await prisma.goalContribution.aggregate({
      where: { goalId },
      _sum: { amount: true },
    })
    const savedAfter = roundMoney(Number(agg._sum.amount ?? 0) - removed)
    if (savedAfter < 0) {
      return fail(
        'This transaction funded a goal that has since been withdrawn from; it cannot be deleted',
        'transactionFundedWithdrawnGoal'
      )
    }
    const goal = contributions.find((c) => c.goalId === goalId)!.goal
    if (goal.status === 'ACHIEVED' && savedAfter < Number(goal.targetAmount)) {
      reopenGoalIds.push(goalId)
    }
  }

  const reopenDebtIds = [
    ...new Set(scheduleItems.filter((i) => i.debt.status === 'PAID_OFF').map((i) => i.debtId)),
  ]
  const accrualKey =
    existing.entrySource === 'AUTO' && existing.externalId?.startsWith(ACCRUAL_KEY_PREFIX)
      ? existing.externalId
      : null

  await prisma.$transaction(async (tx) => {
    if (scheduleItems.length > 0) {
      await tx.debtScheduleItem.updateMany({
        where: { id: { in: scheduleItems.map((i) => i.id) } },
        data: { paid: false, paidAt: null, paidAmount: null, transactionId: null },
      })
    }
    if (reopenDebtIds.length > 0) {
      await tx.debt.updateMany({
        where: { id: { in: reopenDebtIds }, userId, status: 'PAID_OFF' },
        data: { status: 'ACTIVE' },
      })
    }
    if (contributions.length > 0) {
      await tx.goalContribution.deleteMany({
        where: { id: { in: contributions.map((c) => c.id) } },
      })
    }
    if (reopenGoalIds.length > 0) {
      await tx.goal.updateMany({
        where: { id: { in: reopenGoalIds }, userId, status: 'ACHIEVED' },
        data: { status: 'ACTIVE' },
      })
    }
    if (accrualKey) {
      await tx.incomeAccrualSkip.createMany({
        data: [{ userId, externalId: accrualKey }],
        skipDuplicates: true,
      })
    }
    await tx.transaction.delete({ where: { id } })
  })

  // An unpaid installment or a smaller goal balance changes this month's plan
  if (scheduleItems.length > 0 || contributions.length > 0) {
    await regenerateCurrentPlan(userId)
  }

  return ok(undefined)
}
