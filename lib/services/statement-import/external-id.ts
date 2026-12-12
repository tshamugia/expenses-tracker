/**
 * Stable external ids for imported statement lines (Phase 6A).
 *
 * The id goes into ImportRow.externalId and Transaction.externalId, whose
 * `@@unique([userId, externalId])` blocks a second import of the same line at
 * the database level.
 *
 * - The bank's own transaction id, when the file has one:
 *   `import:<source>:<id>`.
 * - Otherwise a SHA-256 of date|amount|currency|description|account:
 *   `import:h:<hex>`. Two genuinely separate payments with identical details
 *   on the same day (two coffees) would hash alike, so repeats within one file
 *   get an occurrence suffix (`…#2`). Re-importing the same file, or an
 *   overlapping statement that holds both payments, gives the same ids.
 */

import { createHash } from 'node:crypto'
import type { ParsedLine } from './mapping'

export type ParsedRow = ParsedLine & { externalId: string }

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** The hash input for a line without a bank id — whitespace and case of the description do not matter. */
export function hashKey(line: Pick<ParsedLine, 'date' | 'amount' | 'currency' | 'description' | 'account'>): string {
  return [
    dayKey(line.date),
    line.amount.toFixed(2),
    line.currency,
    line.description.replace(/\s+/g, ' ').trim().toUpperCase(),
    (line.account ?? '').replace(/\s+/g, ''),
  ].join('|')
}

/** Give every line its external id. `source` namespaces bank ids ("TBC", "BOG", "CSV"). */
export function assignExternalIds(lines: ParsedLine[], source: string): ParsedRow[] {
  const seen = new Map<string, number>()
  return lines.map((line) => {
    if (line.bankId) {
      return { ...line, externalId: `import:${source}:${line.bankId}` }
    }
    const hash = createHash('sha256').update(hashKey(line)).digest('hex')
    const n = (seen.get(hash) ?? 0) + 1
    seen.set(hash, n)
    return { ...line, externalId: n === 1 ? `import:h:${hash}` : `import:h:${hash}#${n}` }
  })
}
