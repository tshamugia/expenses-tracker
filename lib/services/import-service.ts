/**
 * Bank statement import (Phase 6A) — userId-first, no session, no
 * revalidation. The Server Actions in lib/actions/import-actions.ts wrap it.
 *
 * Pipeline: file → table of cells → column mapping → statement lines with
 * stable external ids → dedup → categorisation rules → ImportBatch +
 * ImportRows. An expense a learnt rule recognises enters the ledger at once
 * (AUTO_CATEGORIZED); the rest go to a review queue, where the user confirms
 * (→ Transaction with entrySource IMPORT, and the rule is learnt), edits,
 * links to a transaction they already entered, or ignores each one.
 * A whole batch can be undone: the transactions it created are deleted and
 * links it made are cleared.
 */

import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/db/prisma'
import { ACCRUAL_KEY_PREFIX } from '@/lib/services/income-accrual'
import { fail, ok, OutcomeError, type Failure, type Outcome } from '@/lib/services/outcome'
import { SUPPORTED_CURRENCIES } from '@/lib/services/quick-add'
import { getDefaultCurrency } from '@/lib/services/spend-status-service'
import { categorize, normalizePattern } from '@/lib/services/statement-import/categorizer'
import { findDuplicates, POSSIBLE_DUPLICATE_DAYS } from '@/lib/services/statement-import/dedup'
import {
  guessMapping,
  validateMapping,
  type ColumnMapping,
} from '@/lib/services/statement-import/mapping'
import {
  CSV_PARSER_ID,
  detectParser,
  parseWithMapping,
  PRESET_PARSERS,
  readStatementFile,
  type ReadOutcome,
} from '@/lib/services/statement-import/parser'
import type {
  CategoryRuleItem,
  ImportBatchDetail,
  ImportBatchListItem,
  ImportSummary,
  RecategorizeRowInput,
  ReviewRowInput,
  StatementPreview,
  UndoImportResult,
} from '@/types/import-types'

const DAY_MS = 86_400_000
const SAMPLE_ROWS = 5
const HISTORY_LIMIT = 50

/** Ledger entries a statement line may repeat (and be linked to). */
const LINKABLE_SOURCES = ['MANUAL', 'CLAUDE', 'AUTO'] as const

const READ_ERRORS: Record<Exclude<ReadOutcome, { ok: true }>['error'], () => Failure> = {
  empty: () => fail('The file has no statement rows', 'statementEmpty'),
  unreadable: () => fail('The file could not be read', 'statementUnreadable'),
  unsupported: () =>
    fail(
      'Upload a CSV or XLSX file (save an old .xls statement as .xlsx first)',
      'statementUnsupported'
    ),
  tooLarge: () => fail('The file is too large (at most 1 MB and 2000 rows)', 'statementTooLarge'),
}

function cleanFileName(name: string): string {
  return (name.split(/[\\/]/).pop() || 'statement').trim().slice(0, 200)
}

/** Read the file and suggest a mapping, without writing anything. */
export async function previewStatementForUser(
  userId: string,
  fileName: string,
  bytes: Uint8Array
): Promise<Outcome<StatementPreview>> {
  const read = await readStatementFile(fileName, bytes)
  if (!read.ok) return READ_ERRORS[read.error]()
  const { table } = read

  const preset = detectParser(table)
  const suggestedMapping = preset?.mapping(table) ?? guessMapping(table.headers)
  const defaultCurrency = await getDefaultCurrency(userId)

  return ok({
    fileName: cleanFileName(fileName),
    headers: table.headers,
    sample: table.rows.slice(0, SAMPLE_ROWS),
    rowCount: table.rows.length,
    detectedBank: preset?.id ?? null,
    suggestedMapping,
    presets: PRESET_PARSERS.map((p) => ({ id: p.id, verified: p.verified, mapping: p.mapping(table) })),
    defaultCurrency,
  })
}

export interface ImportStatementInput {
  fileName: string
  bytes: Uint8Array
  /**
   * A bank preset id ("TBC", "BOG"); omitted or "CSV" means the user's own
   * mapping. With a preset, `mapping` (when given) overrides the preset's.
   */
  bank?: string | null
  mapping?: ColumnMapping | null
  /** Currency for files without a currency column; the user's default when omitted. */
  currency?: string | null
}

/**
 * Parse, dedupe, categorise and store a statement as one batch, atomically.
 * Expenses a learnt rule recognises become Transactions right away; other new
 * lines wait in the review queue; known lines are recorded as DUPLICATE so
 * the batch shows what was skipped.
 */
export async function importStatementForUser(
  userId: string,
  input: ImportStatementInput
): Promise<Outcome<ImportSummary>> {
  const read = await readStatementFile(input.fileName, input.bytes)
  if (!read.ok) return READ_ERRORS[read.error]()
  const { table } = read

  let source = CSV_PARSER_ID
  let mapping: ColumnMapping | null = input.mapping ?? null
  if (input.bank && input.bank !== CSV_PARSER_ID) {
    const preset = PRESET_PARSERS.find((p) => p.id === input.bank)
    if (!preset) return fail('Unknown bank format', 'unknownBankFormat')
    source = preset.id
    // The user may have corrected the preset's mapping on the upload screen
    mapping = mapping ?? preset.mapping(table)
    if (!mapping) {
      return fail('The file does not match this bank format — map the columns yourself', 'bankFormatMismatch')
    }
  }
  if (!mapping) {
    return fail('Choose which columns hold the date, amount and description', 'chooseMappingColumns')
  }
  const mappingError = validateMapping(mapping, table.headers.length)
  if (mappingError) return fail(mappingError.error, mappingError.code)

  const currency = input.currency || (await getDefaultCurrency(userId))
  if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(currency)) {
    return fail('Unsupported currency', 'unsupportedCurrency')
  }

  const { rows, skipped } = parseWithMapping(table, mapping, source, {
    defaultCurrency: currency,
    supportedCurrencies: SUPPORTED_CURRENCIES,
  })
  if (rows.length === 0) {
    return fail(
      'No transactions could be read from the file — check the column mapping',
      'noTransactionsRead'
    )
  }

  const externalIds = rows.map((r) => r.externalId)
  const times = rows.map((r) => r.date.getTime())
  const from = new Date(Math.min(...times) - POSSIBLE_DUPLICATE_DAYS * DAY_MS)
  const to = new Date(Math.max(...times) + POSSIBLE_DUPLICATE_DAYS * DAY_MS)

  const [ledgerMatches, importMatches, candidates] = await Promise.all([
    prisma.transaction.findMany({
      where: { userId, externalId: { in: externalIds } },
      select: { externalId: true },
    }),
    prisma.importRow.findMany({
      where: { externalId: { in: externalIds }, batch: { userId } },
      select: { externalId: true },
    }),
    prisma.transaction.findMany({
      where: {
        userId,
        entrySource: { in: [...LINKABLE_SOURCES] },
        date: { gte: from, lte: to },
        OR: [{ externalId: null }, { externalId: { startsWith: ACCRUAL_KEY_PREFIX } }],
      },
      select: { id: true, type: true, amount: true, currency: true, date: true },
    }),
  ])

  const known = new Set<string>([
    ...ledgerMatches.map((t) => t.externalId!).filter(Boolean),
    ...importMatches.map((r) => r.externalId),
  ])
  const results = findDuplicates(
    rows,
    known,
    candidates.map((c) => ({ ...c, amount: Number(c.amount) }))
  )

  // Learnt rules categorise new expenses. A line that may repeat a manual
  // entry always goes to review, so a rule never books a double.
  const rules = await prisma.categoryRule.findMany({ where: { userId } })
  const plans = rows.map((row, i) => {
    const result = results[i]
    if (result.status === 'DUPLICATE') return { status: 'DUPLICATE' as const, row }
    const match =
      row.amount < 0 && !result.possibleDuplicateId ? categorize(row.description, rules) : null
    if (match) {
      return { status: 'AUTO_CATEGORIZED' as const, row, match, transactionId: randomUUID() }
    }
    return { status: 'NEEDS_REVIEW' as const, row, possibleDuplicateId: result.possibleDuplicateId }
  })

  const duplicateRows = plans.filter((p) => p.status === 'DUPLICATE').length
  const autoPlans = plans.filter((p) => p.status === 'AUTO_CATEGORIZED')
  const autoRows = autoPlans.length
  const reviewRows = rows.length - duplicateRows - autoRows
  const hitsByRule = new Map<string, number>()
  for (const p of autoPlans) hitsByRule.set(p.match.ruleId, (hitsByRule.get(p.match.ruleId) ?? 0) + 1)

  const batch = await prisma.$transaction(async (tx) => {
    const created = await tx.importBatch.create({
      data: {
        userId,
        bank: source,
        fileName: cleanFileName(input.fileName),
        status: reviewRows > 0 ? 'REVIEW_NEEDED' : 'COMPLETED',
        totalRows: rows.length,
        autoRows,
        reviewRows,
        duplicateRows,
        skippedRows: skipped.length,
      },
    })
    if (autoPlans.length > 0) {
      await tx.transaction.createMany({
        data: autoPlans.map((p) => ({
          id: p.transactionId,
          userId,
          type: 'EXPENSE' as const,
          amount: Math.abs(p.row.amount),
          currency: p.row.currency,
          date: p.row.date,
          categoryId: p.match.categoryId,
          description: p.row.description,
          entrySource: 'IMPORT' as const,
          externalId: p.row.externalId,
        })),
      })
      for (const [ruleId, hits] of hitsByRule) {
        await tx.categoryRule.update({ where: { id: ruleId }, data: { hitCount: { increment: hits } } })
      }
    }
    await tx.importRow.createMany({
      data: plans.map((p) => ({
        batchId: created.id,
        externalId: p.row.externalId,
        date: p.row.date,
        amount: p.row.amount,
        currency: p.row.currency,
        description: p.row.description,
        status: p.status,
        possibleDuplicateId: p.status === 'NEEDS_REVIEW' ? p.possibleDuplicateId : null,
        ...(p.status === 'AUTO_CATEGORIZED' && {
          categoryId: p.match.categoryId,
          matchedRuleId: p.match.ruleId,
          transactionId: p.transactionId,
        }),
      })),
    })
    return created
  })

  return ok({
    batchId: batch.id,
    totalRows: rows.length,
    autoRows,
    reviewRows,
    duplicateRows,
    skippedRows: skipped.length,
  })
}

type StatusCounts = Partial<Record<string, number>>

function listItem(
  batch: {
    id: string
    bank: string
    fileName: string
    status: ImportBatchListItem['status']
    createdAt: Date
    totalRows: number
    autoRows: number
    duplicateRows: number
    skippedRows: number
  },
  counts: StatusCounts
): ImportBatchListItem {
  return {
    id: batch.id,
    bank: batch.bank,
    fileName: batch.fileName,
    status: batch.status,
    createdAt: batch.createdAt,
    totalRows: batch.totalRows,
    autoRows: batch.autoRows,
    duplicateRows: batch.duplicateRows,
    skippedRows: batch.skippedRows,
    pendingRows: counts.NEEDS_REVIEW ?? 0,
    importedRows: (counts.AUTO_CATEGORIZED ?? 0) + (counts.CONFIRMED ?? 0),
  }
}

/** The user's latest import batches with their review progress. */
export async function getImportHistoryForUser(userId: string): Promise<ImportBatchListItem[]> {
  const batches = await prisma.importBatch.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_LIMIT,
  })
  if (batches.length === 0) return []

  const groups = await prisma.importRow.groupBy({
    by: ['batchId', 'status'],
    where: { batchId: { in: batches.map((b) => b.id) } },
    _count: { _all: true },
  })
  const counts = new Map<string, StatusCounts>()
  for (const g of groups) {
    const c = counts.get(g.batchId) ?? {}
    c[g.status] = g._count._all
    counts.set(g.batchId, c)
  }
  return batches.map((b) => listItem(b, counts.get(b.id) ?? {}))
}

/** One batch with its rows and what the review queue needs (categories, income sources). */
export async function getImportBatchForUser(
  userId: string,
  batchId: string
): Promise<Outcome<ImportBatchDetail>> {
  const batch = await prisma.importBatch.findFirst({
    where: { id: batchId, userId },
    include: { rows: { orderBy: [{ date: 'asc' }, { id: 'asc' }] } },
  })
  if (!batch) return fail('Import not found or access denied', 'importNotFound')

  const duplicateIds = [
    ...new Set(batch.rows.map((r) => r.possibleDuplicateId).filter((id): id is string => !!id)),
  ]
  const ruleIds = [
    ...new Set(batch.rows.map((r) => r.matchedRuleId).filter((id): id is string => !!id)),
  ]
  const [possibleDuplicates, categories, incomeSources, matchedRules] = await Promise.all([
    prisma.transaction.findMany({
      where: { id: { in: duplicateIds }, userId },
      include: { category: { select: { categoryName: true } } },
    }),
    prisma.category.findMany({
      where: { userId },
      select: { id: true, categoryName: true, color: true },
      orderBy: { categoryName: 'asc' },
    }),
    prisma.incomeSource.findMany({
      where: { userId, isActive: true, type: 'VARIABLE' },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.categoryRule.findMany({
      where: { id: { in: ruleIds }, userId },
      select: { id: true, pattern: true },
    }),
  ])
  const rulePattern = new Map(matchedRules.map((r) => [r.id, r.pattern]))
  const duplicateById = new Map(possibleDuplicates.map((t) => [t.id, t]))

  const counts: StatusCounts = {}
  for (const r of batch.rows) counts[r.status] = (counts[r.status] ?? 0) + 1

  return ok({
    ...listItem(batch, counts),
    rows: batch.rows.map((r) => {
      const dup = r.possibleDuplicateId ? duplicateById.get(r.possibleDuplicateId) : undefined
      return {
        id: r.id,
        date: r.date,
        amount: Number(r.amount),
        currency: r.currency,
        description: r.description,
        status: r.status,
        categoryId: r.categoryId,
        transactionId: r.transactionId,
        matchedRulePattern: r.matchedRuleId ? (rulePattern.get(r.matchedRuleId) ?? null) : null,
        possibleDuplicate: dup
          ? {
              id: dup.id,
              date: dup.date,
              amount: Number(dup.amount),
              currency: dup.currency,
              description: dup.description,
              categoryName: dup.category?.categoryName ?? null,
            }
          : null,
      }
    }),
    categories,
    incomeSources,
  })
}

const ALREADY_REVIEWED = 'This row has already been reviewed'
const ALREADY_REVIEWED_CODE = 'importRowAlreadyReviewed' as const

type Tx = Prisma.TransactionClient

/** Move a row out of the review queue; throws when another request got there first. */
async function claimRow(
  tx: Tx,
  rowId: string,
  data: Prisma.ImportRowUpdateManyMutationInput
): Promise<void> {
  const { count } = await tx.importRow.updateMany({
    where: { id: rowId, status: 'NEEDS_REVIEW' },
    data,
  })
  if (count === 0) throw new OutcomeError(ALREADY_REVIEWED, ALREADY_REVIEWED_CODE)
}

/** REVIEW_NEEDED while any row waits in the queue, else COMPLETED. */
async function refreshBatchStatus(tx: Tx, batchId: string): Promise<void> {
  const remaining = await tx.importRow.count({ where: { batchId, status: 'NEEDS_REVIEW' } })
  await tx.importBatch.update({
    where: { id: batchId },
    data: { status: remaining > 0 ? 'REVIEW_NEEDED' : 'COMPLETED' },
  })
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

const PATTERN_TOO_SHORT = () => fail('The rule needs at least 3 characters', 'rulePatternTooShort')

/**
 * Remember "descriptions containing `pattern` go to `categoryId`". An
 * existing rule with the same pattern is re-pointed (the user corrected it).
 * Learning is best-effort: losing a race to an identical rule is fine.
 */
async function learnRule(userId: string, pattern: string, categoryId: string): Promise<void> {
  try {
    await prisma.categoryRule.upsert({
      where: { userId_pattern: { userId, pattern } },
      create: { userId, pattern, categoryId },
      update: { categoryId },
    })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
  }
}

/**
 * Resolve one row of the review queue:
 * - confirm: create the Transaction (entrySource IMPORT, externalId from the
 *   row), optionally with an edited description/date. Expenses need a
 *   category; income may name a variable income source. With `learnRule`, an
 *   expense also teaches a rule (pattern → category) for later imports.
 * - ignore: drop the row (it stays ignored on later imports).
 * - link: the user already entered this payment — no new transaction; the
 *   row points at theirs, which also gets the row's externalId (unless it
 *   already has one, as stable-income accruals do).
 */
export async function reviewImportRowForUser(
  userId: string,
  rowId: string,
  input: ReviewRowInput
): Promise<Outcome<{ transactionId: string | null }>> {
  // SECURITY: the row's batch must belong to the user
  const row = await prisma.importRow.findFirst({ where: { id: rowId, batch: { userId } } })
  if (!row) return fail('Import row not found or access denied', 'importRowNotFound')
  if (row.status !== 'NEEDS_REVIEW') return fail(ALREADY_REVIEWED, ALREADY_REVIEWED_CODE)

  const amount = Number(row.amount)
  const type = amount < 0 ? 'EXPENSE' : 'INCOME'

  try {
    if (input.action === 'ignore') {
      await prisma.$transaction(async (tx) => {
        await claimRow(tx, row.id, { status: 'IGNORED' })
        await refreshBatchStatus(tx, row.batchId)
      })
      return ok({ transactionId: null })
    }

    if (input.action === 'link') {
      const existing = await prisma.transaction.findFirst({
        where: { id: input.transactionId, userId },
      })
      if (!existing) return fail('Transaction not found or access denied', 'transactionNotFound')
      if (!(LINKABLE_SOURCES as readonly string[]).includes(existing.entrySource)) {
        return fail('Only a transaction you entered yourself can be linked', 'onlyManualLinkable')
      }
      if (existing.type !== type) {
        return fail('The transaction is not of the same type', 'transactionTypeMismatch')
      }

      await prisma.$transaction(async (tx) => {
        await claimRow(tx, row.id, { status: 'CONFIRMED', transactionId: existing.id })
        if (existing.externalId === null) {
          await tx.transaction.update({
            where: { id: existing.id },
            data: { externalId: row.externalId },
          })
        }
        await refreshBatchStatus(tx, row.batchId)
      })
      return ok({ transactionId: existing.id })
    }

    // confirm
    let categoryId: string | null = null
    let incomeSourceId: string | null = null
    if (type === 'EXPENSE') {
      if (!input.categoryId) return fail('Choose a category', 'chooseCategory')
      const category = await prisma.category.findFirst({ where: { id: input.categoryId, userId } })
      if (!category) return fail('Category not found or access denied', 'categoryNotFound')
      categoryId = category.id
    } else if (input.incomeSourceId) {
      const source = await prisma.incomeSource.findFirst({
        where: { id: input.incomeSourceId, userId },
      })
      if (!source) return fail('Income source not found or access denied', 'incomeSourceNotFound')
      if (source.type === 'STABLE') {
        return fail('Stable income is recorded automatically every month', 'stableIncomeAutomatic')
      }
      incomeSourceId = source.id
    }
    if (input.date !== undefined && isNaN(input.date.getTime())) return fail('Invalid date', 'invalidDate')
    const description = (input.description?.trim() || row.description).slice(0, 500)
    const pattern = type === 'EXPENSE' && input.learnRule ? normalizePattern(input.learnRule.pattern) : null
    if (type === 'EXPENSE' && input.learnRule && !pattern) return PATTERN_TOO_SHORT()

    const transaction = await prisma.$transaction(async (tx) => {
      await claimRow(tx, row.id, { status: 'CONFIRMED', categoryId })
      const created = await tx.transaction.create({
        data: {
          userId,
          type,
          amount: Math.abs(amount),
          currency: row.currency,
          date: input.date ?? row.date,
          categoryId,
          incomeSourceId,
          description,
          entrySource: 'IMPORT',
          externalId: row.externalId,
        },
      })
      await tx.importRow.update({ where: { id: row.id }, data: { transactionId: created.id } })
      await refreshBatchStatus(tx, row.batchId)
      return created
    })
    if (pattern && categoryId) await learnRule(userId, pattern, categoryId)
    return ok({ transactionId: transaction.id })
  } catch (error) {
    if (error instanceof OutcomeError) return fail(error.message, error.code, error.values)
    if (isUniqueViolation(error)) {
      // Another import (or a link) put this line into the ledger meanwhile
      await prisma.$transaction(async (tx) => {
        await tx.importRow.updateMany({
          where: { id: row.id, status: 'NEEDS_REVIEW' },
          data: { status: 'DUPLICATE' },
        })
        await refreshBatchStatus(tx, row.batchId)
      })
      return fail(
        'This transaction is already in your ledger; the row was marked as a duplicate',
        'alreadyInLedger'
      )
    }
    throw error
  }
}

/**
 * Undo a whole batch: delete the transactions it created, clear the
 * externalId it wrote onto linked transactions, and remove the batch with its
 * rows — the same file can then be imported again. Transactions that were
 * since used for a goal contribution or a debt payment block the undo.
 */
export async function undoImportBatchForUser(
  userId: string,
  batchId: string
): Promise<Outcome<UndoImportResult>> {
  const batch = await prisma.importBatch.findFirst({
    where: { id: batchId, userId },
    include: {
      rows: { where: { transactionId: { not: null } }, select: { transactionId: true, externalId: true } },
    },
  })
  if (!batch) return fail('Import not found or access denied', 'importNotFound')

  const rowExternalId = new Map(batch.rows.map((r) => [r.transactionId!, r.externalId]))
  const transactions =
    rowExternalId.size > 0
      ? await prisma.transaction.findMany({
          where: { id: { in: [...rowExternalId.keys()] }, userId },
          select: { id: true, entrySource: true, externalId: true },
        })
      : []
  // Only touch what this batch wrote: the externalId still matches the row's
  const ownedByBatch = transactions.filter((t) => t.externalId === rowExternalId.get(t.id))
  const createdIds = ownedByBatch.filter((t) => t.entrySource === 'IMPORT').map((t) => t.id)
  const linkedIds = ownedByBatch.filter((t) => t.entrySource !== 'IMPORT').map((t) => t.id)

  if (createdIds.length > 0) {
    const [contributions, installments] = await Promise.all([
      prisma.goalContribution.count({ where: { transactionId: { in: createdIds } } }),
      prisma.debtScheduleItem.count({ where: { transactionId: { in: createdIds } } }),
    ])
    if (contributions > 0 || installments > 0) {
      return fail(
        'Some imported transactions are used by a goal or a debt payment; remove those first',
        'importUsedByGoalOrDebt'
      )
    }
  }

  await prisma.$transaction(async (tx) => {
    if (createdIds.length > 0) {
      await tx.transaction.deleteMany({ where: { id: { in: createdIds }, userId } })
    }
    if (linkedIds.length > 0) {
      await tx.transaction.updateMany({
        where: { id: { in: linkedIds }, userId },
        data: { externalId: null },
      })
    }
    await tx.importBatch.delete({ where: { id: batch.id } })
  })

  return ok({ deletedTransactions: createdIds.length, unlinkedTransactions: linkedIds.length })
}

/**
 * Change the category of an imported expense that is already in the ledger
 * (auto-categorised by a rule, or confirmed earlier). With `learnRule` the
 * correction is remembered: the pattern's rule is created or re-pointed, so
 * the next import of the same merchant lands in the new category.
 */
export async function recategorizeImportRowForUser(
  userId: string,
  rowId: string,
  input: RecategorizeRowInput
): Promise<Outcome<void>> {
  const row = await prisma.importRow.findFirst({ where: { id: rowId, batch: { userId } } })
  if (!row) return fail('Import row not found or access denied', 'importRowNotFound')
  if (!row.transactionId || (row.status !== 'AUTO_CATEGORIZED' && row.status !== 'CONFIRMED')) {
    return fail(
      'Only an imported expense in the ledger can be re-categorised',
      'onlyImportedExpenseRecategorize'
    )
  }
  const transaction = await prisma.transaction.findFirst({
    where: { id: row.transactionId, userId },
  })
  if (!transaction || transaction.entrySource !== 'IMPORT' || transaction.type !== 'EXPENSE') {
    return fail(
      'Only an imported expense in the ledger can be re-categorised',
      'onlyImportedExpenseRecategorize'
    )
  }
  const category = await prisma.category.findFirst({ where: { id: input.categoryId, userId } })
  if (!category) return fail('Category not found or access denied', 'categoryNotFound')
  const pattern = input.learnRule ? normalizePattern(input.learnRule.pattern) : null
  if (input.learnRule && !pattern) return PATTERN_TOO_SHORT()

  await prisma.$transaction(async (tx) => {
    await tx.transaction.update({ where: { id: transaction.id }, data: { categoryId: category.id } })
    await tx.importRow.update({ where: { id: row.id }, data: { categoryId: category.id } })
  })
  if (pattern) await learnRule(userId, pattern, category.id)
  return ok(undefined)
}

/** The user's learnt rules, most used first. */
export async function getCategoryRulesForUser(userId: string): Promise<CategoryRuleItem[]> {
  const rules = await prisma.categoryRule.findMany({
    where: { userId },
    include: { category: { select: { categoryName: true, color: true } } },
    orderBy: [{ hitCount: 'desc' }, { pattern: 'asc' }],
  })
  return rules.map((r) => ({
    id: r.id,
    pattern: r.pattern,
    categoryId: r.categoryId,
    categoryName: r.category.categoryName,
    categoryColor: r.category.color,
    hitCount: r.hitCount,
    updatedAt: r.updatedAt,
  }))
}

/** Edit a rule's pattern and/or category. */
export async function updateCategoryRuleForUser(
  userId: string,
  id: string,
  input: { pattern?: string; categoryId?: string }
): Promise<Outcome<void>> {
  const rule = await prisma.categoryRule.findFirst({ where: { id, userId } })
  if (!rule) return fail('Rule not found or access denied', 'ruleNotFound')
  let pattern: string | undefined
  if (input.pattern !== undefined) {
    pattern = normalizePattern(input.pattern) ?? undefined
    if (!pattern) return PATTERN_TOO_SHORT()
  }
  if (input.categoryId !== undefined) {
    const category = await prisma.category.findFirst({ where: { id: input.categoryId, userId } })
    if (!category) return fail('Category not found or access denied', 'categoryNotFound')
  }
  try {
    await prisma.categoryRule.update({
      where: { id: rule.id },
      data: { pattern, categoryId: input.categoryId },
    })
  } catch (error) {
    if (isUniqueViolation(error)) return fail('A rule with this pattern already exists', 'ruleExists')
    throw error
  }
  return ok(undefined)
}

/** Forget a rule; rows it categorised keep their category. */
export async function deleteCategoryRuleForUser(userId: string, id: string): Promise<Outcome<void>> {
  const { count } = await prisma.categoryRule.deleteMany({ where: { id, userId } })
  if (count === 0) return fail('Rule not found or access denied', 'ruleNotFound')
  return ok(undefined)
}
