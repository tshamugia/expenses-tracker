/**
 * Currency Conversion Utilities
 * Helper functions for converting between currencies using NBG rates
 */

import type { CurrencyRate } from '@/lib/services/currency'

export type Currency = 'GEL' | 'USD' | 'EUR'

/**
 * Convert amount from one currency to another using NBG rates
 * @param amount - Amount to convert
 * @param fromCurrency - Source currency
 * @param toCurrency - Target currency
 * @param usdRate - USD exchange rate from NBG
 * @param eurRate - EUR exchange rate from NBG
 * @returns Converted amount
 */
export function convertCurrency(
  amount: number,
  fromCurrency: Currency,
  toCurrency: Currency,
  usdRate: CurrencyRate | null,
  eurRate: CurrencyRate | null
): number {
  // If same currency, no conversion needed
  if (fromCurrency === toCurrency) return amount

  // Only the rates this conversion actually uses are required; a missing EUR
  // rate must not break a USD ↔ GEL conversion. getMainCurrencyRates already
  // falls back to the last known rate, so a missing rate here means none was
  // ever stored — the amount is returned unconverted as a last resort.
  const rateFor = (currency: Currency): number | null => {
    if (currency === 'GEL') return 1
    const rate = currency === 'USD' ? usdRate : currency === 'EUR' ? eurRate : null
    return rate && rate.rate > 0 ? rate.rate : null
  }
  const fromRate = rateFor(fromCurrency)
  const toRate = rateFor(toCurrency)
  if (fromRate === null || toRate === null) return amount

  // Convert to GEL first, then from GEL to the target currency
  return (amount * fromRate) / toRate
}

/**
 * Get currency symbol
 * @param currency - Currency code
 * @returns Currency symbol
 */
export function getCurrencySymbol(currency: Currency): string {
  switch (currency) {
    case 'GEL':
      return '₾'
    case 'USD':
      return '$'
    case 'EUR':
      return '€'
    default:
      return currency
  }
}
