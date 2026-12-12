/**
 * Monthly normalisation of recurring bills (issue #24). A recurring `Expense`
 * stores its cadence as an RRULE string (`recurrenceRule`, e.g.
 * "RRULE:FREQ=YEARLY;INTERVAL=1"); the monthly plan and the reserve target need
 * the bill's average cost per month. Pure — no DB, auth or Date.now.
 */

import { roundMoney } from '@/lib/services/amortization'
import { parseRecurrenceRule } from '@/lib/utils/date-helpers'

/** Days per year used to spread a daily bill over 12 months. */
const DAYS_PER_YEAR = 365
/** Weeks per year used to spread a weekly bill over 12 months. */
const WEEKS_PER_YEAR = 52

/**
 * How many times per month a rule occurs on average.
 * DAILY → 365/12 ÷ interval, WEEKLY → 52/12 ÷ interval,
 * MONTHLY → 1 ÷ interval (INTERVAL=3 is quarterly), YEARLY → 1/12 ÷ interval.
 * A missing or unrecognised rule falls back to once a month — the historic
 * behaviour for a recurring expense without a parsable cadence.
 */
export function monthlyOccurrenceFactor(recurrenceRule: string | null | undefined): number {
  const parsed = parseRecurrenceRule(recurrenceRule)
  if (!parsed) return 1

  const { frequency, interval } = parsed
  switch (frequency) {
    case 'DAILY':
      return DAYS_PER_YEAR / 12 / interval
    case 'WEEKLY':
      return WEEKS_PER_YEAR / 12 / interval
    case 'MONTHLY':
      return 1 / interval
    case 'YEARLY':
      return 1 / (12 * interval)
  }
}

/**
 * Average monthly cost of a recurring bill of `amount` per occurrence,
 * rounded to cents. E.g. 1,200 yearly → 100; 300 quarterly → 100;
 * 100 weekly → 433.33.
 */
export function toMonthlyAmount(
  amount: number,
  recurrenceRule: string | null | undefined
): number {
  return roundMoney(amount * monthlyOccurrenceFactor(recurrenceRule))
}
