import { getCurrencySymbol, type Currency } from '@/lib/utils/currency-conversion'

/** "−45.20 ₾" — signed, two decimals, the currency's symbol. */
export function formatSignedAmount(amount: number, currency: string): string {
  const sign = amount < 0 ? '−' : '+'
  return `${sign}${Math.abs(amount).toFixed(2)} ${getCurrencySymbol(currency as Currency)}`
}

/** A date-only value (stored as UTC midnight) as dd.MM.yyyy. */
export function formatDay(date: Date | string): string {
  const iso = new Date(date).toISOString()
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
}

/** A date-only value as the yyyy-MM-dd an <input type="date"> takes. */
export function toDayInput(date: Date | string): string {
  return new Date(date).toISOString().slice(0, 10)
}

/** yyyy-MM-dd from a date input back to a date-only value (UTC midnight). */
export function fromDayInput(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}
