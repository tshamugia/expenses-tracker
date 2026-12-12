/**
 * Currency Service
 * Fetches exchange rates from National Bank of Georgia API
 */

import prisma from '@/lib/db/prisma'

export interface CurrencyRate {
  code: string
  quantity: number
  rateFormated: string
  diffFormated: string
  rate: number
  name: string
  diff: number
  date: string
  validFromDate: string
}

export interface NBGApiResponse {
  date: string
  currencies: CurrencyRate[]
}

/**
 * Fetch currency rates from NBG API for a specific date
 * @param date - Date in YYYY-MM-DD format (defaults to today)
 * @returns Currency rates data
 */
export async function fetchCurrencyRates(
  date?: string
): Promise<NBGApiResponse | null> {
  try {
    // Use provided date or today's date
    const targetDate = date || new Date().toISOString().split('T')[0]

    const url = `https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/ka/json/?date=${targetDate}`

    const response = await fetch(url, {
      next: { revalidate: 3600 } // Cache for 1 hour
    })

    if (!response.ok) {
      console.error('Failed to fetch currency rates:', response.statusText)
      return null
    }

    const data = await response.json()
    return data[0] as NBGApiResponse
  } catch (error) {
    console.error('Error fetching currency rates:', error)
    return null
  }
}

export interface MainCurrencyRates {
  usd: CurrencyRate | null
  eur: CurrencyRate | null
  date: string | null
  /**
   * True when at least one rate is the last known rate from the database
   * because the NBG API did not answer (or did not include that currency).
   */
  stale: boolean
}

type MainCode = 'USD' | 'EUR'
const MAIN_CODES: MainCode[] = ['USD', 'EUR']

// NBG publication date last written to the DB by this process, per currency,
// so a page load doesn't upsert the same rate again and again.
const persistedDates = new Map<MainCode, string>()

async function persistRates(rates: CurrencyRate[], rateDate: string): Promise<void> {
  const fresh = rates.filter(
    r => persistedDates.get(r.code as MainCode) !== rateDate && Number.isFinite(r.rate) && r.rate > 0
  )
  if (fresh.length === 0) return
  try {
    await Promise.all(
      fresh.map(r =>
        prisma.exchangeRate.upsert({
          where: { code: r.code },
          create: { code: r.code, rate: r.rate, rateDate, data: { ...r } },
          update: { rate: r.rate, rateDate, data: { ...r } },
        })
      )
    )
    for (const r of fresh) persistedDates.set(r.code as MainCode, rateDate)
  } catch (error) {
    // Saving the fallback copy must never break the page that asked for rates.
    console.error('Failed to store last known currency rates:', error)
  }
}

async function loadLastKnownRates(codes: MainCode[]): Promise<Map<MainCode, CurrencyRate>> {
  const result = new Map<MainCode, CurrencyRate>()
  if (codes.length === 0) return result
  try {
    const rows = await prisma.exchangeRate.findMany({ where: { code: { in: codes } } })
    for (const row of rows) {
      const data = row.data as unknown as CurrencyRate
      result.set(row.code as MainCode, {
        ...data,
        code: row.code,
        rate: Number(row.rate),
        date: data?.date ?? row.rateDate,
      })
    }
  } catch (error) {
    console.error('Failed to load last known currency rates:', error)
  }
  return result
}

/**
 * Get specific currency rates (USD and EUR)
 * Falls back to the last known rate stored in the DB when the NBG API is
 * unavailable, and flags the result as `stale` in that case.
 * @param date - Optional date in YYYY-MM-DD format
 * @returns Object with USD and EUR rates
 */
export async function getMainCurrencyRates(date?: string): Promise<MainCurrencyRates> {
  const data = await fetchCurrencyRates(date)

  const fetched = new Map<MainCode, CurrencyRate>()
  for (const code of MAIN_CODES) {
    const rate = data?.currencies?.find(c => c.code === code)
    if (rate && Number.isFinite(rate.rate) && rate.rate > 0) fetched.set(code, rate)
  }

  // Only today's rates are worth keeping as the fallback copy.
  if (data && !date && fetched.size > 0) {
    await persistRates([...fetched.values()], data.date)
  }

  const missing = MAIN_CODES.filter(code => !fetched.has(code))
  const fallback = await loadLastKnownRates(missing)
  if (missing.length > 0) {
    console.warn(
      `NBG rates unavailable for ${missing.join(', ')}; using last known: ${
        [...fallback.keys()].join(', ') || 'none'
      }`
    )
  }

  const usd = fetched.get('USD') ?? fallback.get('USD') ?? null
  const eur = fetched.get('EUR') ?? fallback.get('EUR') ?? null

  return {
    usd,
    eur,
    date: data?.date ?? usd?.date ?? eur?.date ?? null,
    stale: fallback.size > 0,
  }
}

/**
 * Convert amount from GEL to another currency
 * @param amount - Amount in GEL
 * @param rate - Exchange rate from NBG
 * @returns Converted amount
 */
export function convertFromGEL(amount: number, rate: CurrencyRate): number {
  return amount / rate.rate
}

/**
 * Convert amount from another currency to GEL
 * @param amount - Amount in foreign currency
 * @param rate - Exchange rate from NBG
 * @returns Converted amount in GEL
 */
export function convertToGEL(amount: number, rate: CurrencyRate): number {
  return amount * rate.rate
}
