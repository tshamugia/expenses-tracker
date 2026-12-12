import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    exchangeRate: { upsert: vi.fn(), findMany: vi.fn() },
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import type { CurrencyRate } from './currency'
import { convertCurrency } from '@/lib/utils/currency-conversion'

function rate(code: string, value: number, date = '2026-12-12T00:00:00.000Z'): CurrencyRate {
  return {
    code,
    quantity: 1,
    rateFormated: value.toFixed(4),
    diffFormated: '0.0000',
    rate: value,
    name: code,
    diff: 0,
    date,
    validFromDate: date,
  }
}

function nbgResponse(currencies: CurrencyRate[], date = '2026-12-12T00:00:00.000Z') {
  return { ok: true, statusText: 'OK', json: async () => [{ date, currencies }] }
}

// Fresh module per test: the "already persisted" memo is module state.
async function loadService() {
  vi.resetModules()
  return import('./currency')
}

const fetchMock = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  mockPrisma.exchangeRate.upsert.mockResolvedValue({})
  mockPrisma.exchangeRate.findMany.mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('getMainCurrencyRates', () => {
  it('returns live NBG rates and stores them as the last known rates', async () => {
    fetchMock.mockResolvedValue(nbgResponse([rate('USD', 2.7), rate('EUR', 2.9)]))
    const { getMainCurrencyRates } = await loadService()

    const result = await getMainCurrencyRates()

    expect(result.usd?.rate).toBe(2.7)
    expect(result.eur?.rate).toBe(2.9)
    expect(result.stale).toBe(false)
    expect(mockPrisma.exchangeRate.upsert).toHaveBeenCalledTimes(2)
    expect(mockPrisma.exchangeRate.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { code: 'USD' },
        update: expect.objectContaining({ rate: 2.7, rateDate: '2026-12-12T00:00:00.000Z' }),
      })
    )
    expect(mockPrisma.exchangeRate.findMany).not.toHaveBeenCalled()
  })

  it('does not store the same publication date twice in one process', async () => {
    fetchMock.mockResolvedValue(nbgResponse([rate('USD', 2.7), rate('EUR', 2.9)]))
    const { getMainCurrencyRates } = await loadService()

    await getMainCurrencyRates()
    await getMainCurrencyRates()

    expect(mockPrisma.exchangeRate.upsert).toHaveBeenCalledTimes(2)
  })

  it('falls back to the last known DB rates when NBG is down, flagged as stale', async () => {
    fetchMock.mockResolvedValue({ ok: false, statusText: 'Bad Gateway' })
    mockPrisma.exchangeRate.findMany.mockResolvedValue([
      { code: 'USD', rate: '2.7012', rateDate: '2026-12-10', data: rate('USD', 2.7012, '2026-12-10') },
      { code: 'EUR', rate: '2.9534', rateDate: '2026-12-10', data: rate('EUR', 2.9534, '2026-12-10') },
    ])
    const { getMainCurrencyRates } = await loadService()

    const result = await getMainCurrencyRates()

    expect(result.stale).toBe(true)
    expect(result.usd?.rate).toBe(2.7012)
    expect(result.eur?.rate).toBe(2.9534)
    expect(result.date).toBe('2026-12-10')
    expect(mockPrisma.exchangeRate.upsert).not.toHaveBeenCalled()
    // The salary from the issue: $2,000 must not become ₾2,000
    expect(convertCurrency(2000, 'USD', 'GEL', result.usd, result.eur)).toBeCloseTo(5402.4)
  })

  it('falls back when fetch throws', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))
    mockPrisma.exchangeRate.findMany.mockResolvedValue([
      { code: 'USD', rate: 2.7, rateDate: '2026-12-10', data: rate('USD', 2.7, '2026-12-10') },
    ])
    const { getMainCurrencyRates } = await loadService()

    const result = await getMainCurrencyRates()

    expect(result.usd?.rate).toBe(2.7)
    expect(result.eur).toBeNull()
    expect(result.stale).toBe(true)
  })

  it('fills only the currency NBG left out from the DB', async () => {
    fetchMock.mockResolvedValue(nbgResponse([rate('USD', 2.7)]))
    mockPrisma.exchangeRate.findMany.mockResolvedValue([
      { code: 'EUR', rate: 2.95, rateDate: '2026-12-10', data: rate('EUR', 2.95, '2026-12-10') },
    ])
    const { getMainCurrencyRates } = await loadService()

    const result = await getMainCurrencyRates()

    expect(mockPrisma.exchangeRate.findMany).toHaveBeenCalledWith({
      where: { code: { in: ['EUR'] } },
    })
    expect(result.usd?.rate).toBe(2.7)
    expect(result.eur?.rate).toBe(2.95)
    expect(result.stale).toBe(true)
  })

  it('still returns live rates when storing them fails', async () => {
    fetchMock.mockResolvedValue(nbgResponse([rate('USD', 2.7), rate('EUR', 2.9)]))
    mockPrisma.exchangeRate.upsert.mockRejectedValue(new Error('db down'))
    const { getMainCurrencyRates } = await loadService()

    const result = await getMainCurrencyRates()

    expect(result.usd?.rate).toBe(2.7)
    expect(result.stale).toBe(false)
  })

  it('does not store historical rates requested by date', async () => {
    fetchMock.mockResolvedValue(nbgResponse([rate('USD', 2.5), rate('EUR', 2.6)], '2025-01-01'))
    const { getMainCurrencyRates } = await loadService()

    await getMainCurrencyRates('2025-01-01')

    expect(mockPrisma.exchangeRate.upsert).not.toHaveBeenCalled()
  })
})

describe('convertCurrency', () => {
  it('converts USD → GEL with only the USD rate available', () => {
    expect(convertCurrency(100, 'USD', 'GEL', rate('USD', 2.7), null)).toBeCloseTo(270)
  })

  it('converts EUR → USD through GEL', () => {
    expect(convertCurrency(100, 'EUR', 'USD', rate('USD', 2.7), rate('EUR', 2.97))).toBeCloseTo(110)
  })

  it('returns the amount unconverted only when the needed rate was never known', () => {
    expect(convertCurrency(100, 'USD', 'GEL', null, rate('EUR', 2.9))).toBe(100)
  })
})
