/**
 * Goal / reserve withdrawals in the income ledger (issue #20).
 *
 * `withdrawFromGoalForUser` mirrors a withdrawal into the ledger as an INCOME
 * transaction (money returned to spendable) and links it from a negative
 * GoalContribution via `transactionId`. That money was already counted as
 * income when it was first earned, so it must not count again: income
 * actuals, the variable-income forecast and the windfall input all exclude it.
 *
 * Identification needs no schema change: a withdrawal is any GoalContribution
 * with a negative amount and a ledger link. The lookup is not date-bounded,
 * because a ledger transaction's date can be edited after the fact.
 */

import prisma from '@/lib/db/prisma'

/** Ledger transaction ids that mirror a goal/reserve withdrawal for this user. */
export async function findGoalWithdrawalTransactionIds(userId: string): Promise<string[]> {
  const rows = await prisma.goalContribution.findMany({
    where: { goal: { userId }, amount: { lt: 0 }, transactionId: { not: null } },
    select: { transactionId: true, amount: true },
  })
  const ids = new Set<string>()
  for (const row of rows) {
    if (typeof row.transactionId === 'string' && Number(row.amount) < 0) {
      ids.add(row.transactionId)
    }
  }
  return [...ids]
}

/**
 * Prisma `where` fragment that leaves out the given transaction ids. Empty when
 * there is nothing to exclude, so the query stays unchanged for most users.
 */
export function excludeTransactionIds(ids: string[]): { id?: { notIn: string[] } } {
  return ids.length > 0 ? { id: { notIn: ids } } : {}
}
