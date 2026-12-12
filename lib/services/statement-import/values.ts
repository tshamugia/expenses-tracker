/**
 * Cell value parsing for statement import (Phase 6A): amounts, dates and
 * currencies as banks and spreadsheet apps write them. Pure.
 */

/**
 * Parse a money amount. Accepts "-12.50", "12,50", "1 234,56", "1,234.56",
 * "1.234,56", "(12.50)" (accounting negative), a trailing minus "12.50-",
 * and a currency sign or code around the number ("₾12.50", "12.50 GEL").
 * Returns null for anything that is not a number.
 */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/[\s  ']/g, '')
  if (s === '') return null

  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }
  // Currency signs/codes before or after the number
  s = s.replace(/^[A-Za-z₾$€£]+|[A-Za-z₾$€£]+$/g, '')
  if (s.startsWith('-') || s.startsWith('−')) {
    negative = !negative
    s = s.slice(1)
  } else if (s.endsWith('-')) {
    negative = !negative
    s = s.slice(0, -1)
  } else if (s.startsWith('+')) {
    s = s.slice(1)
  }
  if (!/^[0-9.,]+$/.test(s) || !/[0-9]/.test(s)) return null

  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  let normalized: string
  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: the later one is the decimal separator
    const decimal = lastDot > lastComma ? '.' : ','
    const thousands = decimal === '.' ? ',' : '.'
    normalized = s.split(thousands).join('').replace(decimal, '.')
  } else if (lastComma >= 0) {
    // Only commas: "12,50" is a decimal, "1,234" / "1,234,567" are thousands
    const parts = s.split(',')
    const isThousands = parts.length > 2 || (parts.length === 2 && parts[1].length === 3)
    normalized = isThousands ? parts.join('') : parts.join('.')
  } else if (lastDot >= 0) {
    // Only dots: "1.234.567" is thousands; "12.5" / "1.234" read as decimals
    const parts = s.split('.')
    normalized = parts.length > 2 ? parts.join('') : s
  } else {
    normalized = s
  }

  const value = Number(normalized)
  if (!Number.isFinite(value)) return null
  return Math.round((negative ? -value : value) * 100) / 100
}

export type DateOrder = 'DMY' | 'MDY' | 'YMD'

const YMD = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:$|[T\s])/
const XMY = /^(\d{1,2})[-./](\d{1,2})[-./](\d{2}|\d{4})(?:$|[T\s,])/

/** Days from 1899-12-30 (Excel's day zero) for serial dates in spreadsheet exports. */
const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30)

function utcDate(y: number, m: number, d: number): Date | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  const date = new Date(Date.UTC(y, m - 1, d))
  // Reject 31.02 and the like (Date would roll over)
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null
  return date
}

/**
 * Parse a statement date into a date-only value (UTC midnight, the app's
 * convention for calendar days). A time part is ignored. `order` decides
 * whether "03.04.2026" is 3 April (DMY, the Georgian format) or 4 March (MDY);
 * year-first dates are always read as YMD.
 */
export function parseStatementDate(raw: string, order: DateOrder = 'DMY'): Date | null {
  const s = raw.trim()
  if (s === '') return null

  const ymd = YMD.exec(s)
  if (ymd) return utcDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]))

  const xmy = XMY.exec(s)
  if (xmy) {
    const a = Number(xmy[1])
    const b = Number(xmy[2])
    let y = Number(xmy[3])
    if (xmy[3].length === 2) y += 2000
    return order === 'MDY' ? utcDate(y, a, b) : utcDate(y, b, a)
  }

  // Excel serial day number (an XLSX date cell read as a plain number)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s))
    if (serial > 20000 && serial < 80000) {
      return new Date(EXCEL_EPOCH_UTC + serial * 86_400_000)
    }
  }
  return null
}

/**
 * Pick the day/month order for a column of dates: a first part above 12 means
 * day-first, a second part above 12 means month-first; ambiguous columns
 * default to day-first (how Georgian banks write dates).
 */
export function detectDateOrder(values: string[]): DateOrder {
  let dayFirst = false
  let monthFirst = false
  for (const v of values) {
    const m = XMY.exec(v.trim())
    if (!m) continue
    if (Number(m[1]) > 12) dayFirst = true
    if (Number(m[2]) > 12) monthFirst = true
  }
  if (monthFirst && !dayFirst) return 'MDY'
  return 'DMY'
}

const CURRENCY_ALIASES: Record<string, string> = {
  GEL: 'GEL',
  '₾': 'GEL',
  LARI: 'GEL',
  'ლარი': 'GEL',
  'ლ': 'GEL',
  USD: 'USD',
  $: 'USD',
  EUR: 'EUR',
  '€': 'EUR',
}

/** Normalise a currency cell ("gel", "₾", "ლარი") to an ISO code; unknown → the trimmed upper-case value. */
export function normalizeCurrency(raw: string): string {
  const s = raw.trim()
  return CURRENCY_ALIASES[s.toUpperCase()] ?? CURRENCY_ALIASES[s] ?? s.toUpperCase()
}
