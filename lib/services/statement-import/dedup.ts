/**
 * Duplicate detection for statement import (Phase 6A §4.3). Pure.
 *
 * 1. Exact: the line's externalId is already known — a ledger Transaction
 *    has it, or an earlier import row has it (pending, confirmed, ignored or
 *    skipped). Such a line is a DUPLICATE and is skipped. Ignored lines thus
 *    stay ignored when an overlapping statement is imported later.
 * 2. Heuristic: a transaction the user entered by hand (or via Claude, or a
 *    stable-income accrual) with the same type, currency and amount within
 *    ±2 days is probably the same payment. The line still goes to the review
 *    queue, with that transaction offered for linking; nothing is dropped
 *    automatically. Each existing transaction is offered for one line only.
 */

import type { ParsedRow } from './external-id'

export const POSSIBLE_DUPLICATE_DAYS = 2

export interface ExistingTransaction {
  id: string
  type: 'INCOME' | 'EXPENSE'
  amount: number
  currency: string
  date: Date
}

export type DedupResult =
  | { status: 'DUPLICATE' }
  | { status: 'NEW'; possibleDuplicateId: string | null }

const DAY_MS = 86_400_000

/**
 * @param knownExternalIds externalIds already in the ledger or in earlier imports
 * @param candidates transactions entered outside the import that a line may repeat
 *   (callers pass only unlinked ones, i.e. without an import externalId)
 */
export function findDuplicates(
  rows: ParsedRow[],
  knownExternalIds: ReadonlySet<string>,
  candidates: ExistingTransaction[]
): DedupResult[] {
  const seen = new Set<string>()
  const offered = new Set<string>()

  return rows.map((row) => {
    if (knownExternalIds.has(row.externalId) || seen.has(row.externalId)) {
      return { status: 'DUPLICATE' }
    }
    seen.add(row.externalId)

    const type = row.amount < 0 ? 'EXPENSE' : 'INCOME'
    const cents = Math.round(Math.abs(row.amount) * 100)
    let best: { id: string; distance: number } | null = null
    for (const tx of candidates) {
      if (offered.has(tx.id) || tx.type !== type || tx.currency !== row.currency) continue
      if (Math.round(Math.abs(tx.amount) * 100) !== cents) continue
      const distance = Math.abs(Math.round((tx.date.getTime() - row.date.getTime()) / DAY_MS))
      if (distance > POSSIBLE_DUPLICATE_DAYS) continue
      if (!best || distance < best.distance) best = { id: tx.id, distance }
    }
    if (best) offered.add(best.id)
    return { status: 'NEW', possibleDuplicateId: best?.id ?? null }
  })
}
