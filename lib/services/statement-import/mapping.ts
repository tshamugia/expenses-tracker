/**
 * Column mapping for statement import (Phase 6A): which column of the file
 * holds the date, the amount, the description… and how to read them. The
 * generic CSV import lets the user pick the columns; bank presets supply a
 * fixed mapping. Pure.
 */

import {
  detectDateOrder,
  normalizeCurrency,
  parseAmount,
  parseStatementDate,
  type DateOrder,
} from './values'

/** A file read into cells: the header row and the data rows below it. */
export interface RawTable {
  headers: string[]
  rows: string[][]
  /** 1-based row of the header in the file, blank lines not counted (preamble rows come before it). */
  headerLine: number
}

/** Column indices refer to `RawTable.headers`. */
export interface ColumnMapping {
  date: number
  description: number
  /** One signed amount column (negative = money out)… */
  amount?: number | null
  /** …or two columns: money out (debit) and money in (credit). */
  debit?: number | null
  credit?: number | null
  currency?: number | null
  /** The bank's own transaction id/reference, when the file has one. */
  externalId?: number | null
  /** Account/card number, used for the dedup hash when there is no bank id. */
  account?: number | null
  /** The amount column shows money out as positive numbers. */
  invertSign?: boolean
  /** 'auto' reads the date column to decide day/month order. */
  dateOrder?: DateOrder | 'auto'
}

/** A statement line read through a mapping (no externalId yet — see external-id.ts). */
export interface ParsedLine {
  /** 1-based row in the file (blank lines not counted), for messages. */
  line: number
  date: Date
  /** Signed: negative = expense, positive = income. Never 0. */
  amount: number
  currency: string
  description: string
  bankId: string | null
  account: string | null
}

export type SkipReason = 'date' | 'amount' | 'zero' | 'currency' | 'description'

export interface ParseResult {
  lines: ParsedLine[]
  skipped: { line: number; reason: SkipReason }[]
}

export interface ParseOptions {
  /** Used when the mapping has no currency column. */
  defaultCurrency: string
  /** Currencies the ledger accepts; other rows are skipped. */
  supportedCurrencies: readonly string[]
}

/**
 * Find the header row: bank exports often start with a few lines of account
 * details. The header is the first row (within the first 30) that is at least
 * 60% as wide as the widest row and has text, not numbers or dates, in most
 * cells.
 */
export function toTable(cells: string[][]): RawTable | null {
  if (cells.length === 0) return null
  const head = cells.slice(0, 30)
  const width = (row: string[]) => row.filter((c) => c !== '').length
  const maxWidth = Math.max(...head.map(width))
  if (maxWidth < 2) return null
  const isHeaderLike = (row: string[]) => {
    const filled = row.filter((c) => c !== '')
    const texty = filled.filter((c) => parseAmount(c) === null && parseStatementDate(c) === null)
    return width(row) >= Math.max(2, Math.ceil(maxWidth * 0.6)) && texty.length >= filled.length * 0.6
  }
  const index = head.findIndex(isHeaderLike)
  if (index < 0) return null
  const headers = cells[index].map((h, i) => h || `#${i + 1}`)
  const rows = cells.slice(index + 1).map((r) => {
    const padded = r.slice(0, headers.length)
    while (padded.length < headers.length) padded.push('')
    return padded
  })
  return { headers, rows, headerLine: index + 1 }
}

/** Header keywords (English and Georgian) for guessing a mapping. */
const KEYWORDS: Record<keyof Pick<ColumnMapping, 'date' | 'description' | 'amount' | 'debit' | 'credit' | 'currency' | 'externalId' | 'account'>, RegExp> = {
  date: /date|თარიღ/i,
  description: /description|details|narrative|purpose|merchant|დანიშნულება|აღწერ|დეტალ|ოპერაცი/i,
  amount: /amount|sum|თანხა/i,
  debit: /debit|withdraw|money out|paid out|დებეტ|გასავალ|ჩამოჭრ/i,
  credit: /credit|deposit|money in|paid in|კრედიტ|შემოსავალ|ჩარიცხ/i,
  currency: /currency|ccy|ვალუტა/i,
  externalId: /transaction id|reference|ref\.?( no)?$|^id$|ტრანზაქციის (id|ნომერი)|საიდენტიფიკაციო/i,
  account: /account|card|iban|ანგარიშ|ბარათ/i,
}

/** A best-effort mapping from header names; the user confirms or fixes it. */
export function guessMapping(headers: string[]): ColumnMapping {
  const used = new Set<number>()
  const find = (key: keyof typeof KEYWORDS, exclude?: RegExp): number | null => {
    const i = headers.findIndex((h, idx) => !used.has(idx) && KEYWORDS[key].test(h) && !(exclude && exclude.test(h)))
    if (i < 0) return null
    used.add(i)
    return i
  }
  // Order matters: specific columns first so "Value date" or "Debit amount"
  // are not taken by a more generic keyword.
  const externalId = find('externalId')
  const debit = find('debit')
  const credit = find('credit')
  const date = find('date') ?? 0
  used.add(date)
  const currency = find('currency')
  const amount = debit !== null && credit !== null ? null : find('amount')
  const description = find('description') ?? headers.findIndex((_, i) => !used.has(i))
  if (description >= 0) used.add(description)
  const account = find('account')
  return {
    date,
    description: Math.max(0, description),
    amount,
    debit: amount === null ? debit : null,
    credit: amount === null ? credit : null,
    currency,
    externalId,
    account,
    invertSign: false,
    dateOrder: 'auto',
  }
}

/** Why a mapping cannot be used: the English text plus its ActionMessages key. */
export interface MappingProblem {
  error: string
  code:
    | 'mappingColumnOutOfRange'
    | 'mappingChooseDate'
    | 'mappingChooseDescription'
    | 'mappingChooseAmount'
}

const problem = (error: string, code: MappingProblem['code']): MappingProblem => ({ error, code })

/** Why a mapping cannot be used, or null when it is complete and in range. */
export function validateMapping(mapping: ColumnMapping, headerCount: number): MappingProblem | null {
  const inRange = (i: number | null | undefined) =>
    i === null || i === undefined || (Number.isInteger(i) && i >= 0 && i < headerCount)
  const fields = [mapping.date, mapping.description, mapping.amount, mapping.debit, mapping.credit, mapping.currency, mapping.externalId, mapping.account]
  if (!fields.every(inRange)) return problem('Column out of range', 'mappingColumnOutOfRange')
  if (!Number.isInteger(mapping.date)) return problem('Choose the date column', 'mappingChooseDate')
  if (!Number.isInteger(mapping.description)) {
    return problem('Choose the description column', 'mappingChooseDescription')
  }
  const hasAmount = Number.isInteger(mapping.amount)
  const hasPair = Number.isInteger(mapping.debit) || Number.isInteger(mapping.credit)
  if (!hasAmount && !hasPair) {
    return problem('Choose the amount column (or the debit/credit columns)', 'mappingChooseAmount')
  }
  return null
}

const cell = (row: string[], i: number | null | undefined) =>
  i === null || i === undefined ? '' : (row[i] ?? '').trim()

/** Read every data row through the mapping. Unreadable rows are skipped with a reason. */
export function applyMapping(table: RawTable, mapping: ColumnMapping, options: ParseOptions): ParseResult {
  const order: DateOrder =
    !mapping.dateOrder || mapping.dateOrder === 'auto'
      ? detectDateOrder(table.rows.map((r) => cell(r, mapping.date)))
      : mapping.dateOrder
  const hasAmount = Number.isInteger(mapping.amount)

  const lines: ParsedLine[] = []
  const skipped: ParseResult['skipped'] = []
  table.rows.forEach((row, i) => {
    const line = table.headerLine + 1 + i
    const date = parseStatementDate(cell(row, mapping.date), order)
    if (!date) return skipped.push({ line, reason: 'date' })

    let amount: number | null
    if (hasAmount) {
      amount = parseAmount(cell(row, mapping.amount))
      if (amount !== null && mapping.invertSign) amount = -amount
    } else {
      const out = cell(row, mapping.debit) ? parseAmount(cell(row, mapping.debit)) : 0
      const inn = cell(row, mapping.credit) ? parseAmount(cell(row, mapping.credit)) : 0
      amount = out === null || inn === null ? null : Math.round((Math.abs(inn) - Math.abs(out)) * 100) / 100
    }
    if (amount === null) return skipped.push({ line, reason: 'amount' })
    if (amount === 0) return skipped.push({ line, reason: 'zero' })

    const currencyCell = cell(row, mapping.currency)
    const currency = currencyCell ? normalizeCurrency(currencyCell) : options.defaultCurrency
    if (!options.supportedCurrencies.includes(currency)) return skipped.push({ line, reason: 'currency' })

    const description = cell(row, mapping.description).replace(/\s+/g, ' ')
    if (!description) return skipped.push({ line, reason: 'description' })

    lines.push({
      line,
      date,
      amount,
      currency,
      description: description.slice(0, 500),
      bankId: cell(row, mapping.externalId) || null,
      account: cell(row, mapping.account) || null,
    })
  })
  return { lines, skipped }
}
