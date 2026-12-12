/**
 * Statement import types (Phase 6A) shared by the import service, its Server
 * Actions and the /import screens. Amounts are plain numbers (Decimal → number).
 */

import type { ImportRowStatus, ImportStatus } from '@prisma/client'
import type { ColumnMapping } from '@/lib/services/statement-import/mapping'

export type { ColumnMapping, ImportRowStatus, ImportStatus }

/** What the upload step shows before importing: the columns and a few rows. */
export interface StatementPreview {
  fileName: string
  headers: string[]
  sample: string[][]
  rowCount: number
  /** The bank preset that recognised the file, or null for a custom mapping. */
  detectedBank: string | null
  suggestedMapping: ColumnMapping
  /** Every bank preset with the mapping it resolves to for this file (null: headers don't fit). */
  presets: { id: string; verified: boolean; mapping: ColumnMapping | null }[]
  defaultCurrency: string
}

export interface ImportSummary {
  batchId: string
  totalRows: number
  autoRows: number
  reviewRows: number
  duplicateRows: number
  skippedRows: number
}

export interface ImportBatchListItem {
  id: string
  bank: string
  fileName: string
  status: ImportStatus
  createdAt: Date
  totalRows: number
  autoRows: number
  duplicateRows: number
  skippedRows: number
  /** Rows still waiting in the review queue. */
  pendingRows: number
  /** Rows that ended up in the ledger (auto, confirmed or linked). */
  importedRows: number
}

export interface PossibleDuplicate {
  id: string
  date: Date
  amount: number
  currency: string
  description: string | null
  categoryName: string | null
}

export interface ImportRowItem {
  id: string
  date: Date
  /** Signed: negative = expense, positive = income. */
  amount: number
  currency: string
  description: string
  status: ImportRowStatus
  categoryId: string | null
  transactionId: string | null
  /** Pattern of the rule that auto-categorised the row. */
  matchedRulePattern: string | null
  possibleDuplicate: PossibleDuplicate | null
}

export interface ImportBatchDetail extends ImportBatchListItem {
  rows: ImportRowItem[]
  categories: { id: string; categoryName: string; color: string }[]
  /** Variable income sources (stable income is accrued automatically). */
  incomeSources: { id: string; name: string }[]
}

export type ReviewRowInput =
  | {
      action: 'confirm'
      /** Required for an expense row. */
      categoryId?: string | null
      /** Optional for an income row. */
      incomeSourceId?: string | null
      description?: string
      date?: Date
      /** Expense only: remember "descriptions containing this go to this category". */
      learnRule?: { pattern: string } | null
    }
  | { action: 'ignore' }
  | { action: 'link'; transactionId: string }

export interface UndoImportResult {
  deletedTransactions: number
  unlinkedTransactions: number
}

export interface RecategorizeRowInput {
  categoryId: string
  learnRule?: { pattern: string } | null
}

export interface CategoryRuleItem {
  id: string
  pattern: string
  categoryId: string
  categoryName: string
  categoryColor: string
  hitCount: number
  updatedAt: Date
}
