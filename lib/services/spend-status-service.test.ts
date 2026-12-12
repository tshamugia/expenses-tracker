import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, getMainCurrencyRates } = vi.hoisted(() => ({
  mockPrisma: {
    category: { findMany: vi.fn() },
    transaction: { findMany: vi.fn() },
    notificationPreference: { findUnique: vi.fn() },
  },
  getMainCurrencyRates: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/currency', () => ({ getMainCurrencyRates }))

import { computeCategorySpendStatuses, getDefaultCurrency } from './spend-status-service'

const rate = (code: string, value: number) => ({ code, rate: value, quantity: 1 })

beforeEach(() => {
  vi.clearAllMocks()
  getMainCurrencyRates.mockResolvedValue({ usd: rate('USD', 2.7), eur: rate('EUR', 3.0) })
})

describe('getDefaultCurrency', () => {
  it("reads the user's setting and falls back to GEL", async () => {
    mockPrisma.notificationPreference.findUnique.mockResolvedValueOnce({ defaultCurrency: 'USD' })
    expect(await getDefaultCurrency('user-1')).toBe('USD')

    mockPrisma.notificationPreference.findUnique.mockResolvedValueOnce(null)
    expect(await getDefaultCurrency('user-1')).toBe('GEL')
  })
})

describe('computeCategorySpendStatuses', () => {
  it('compares spend with the limit in the same (default) currency', async () => {
    mockPrisma.notificationPreference.findUnique.mockResolvedValue({ defaultCurrency: 'USD' })
    mockPrisma.category.findMany.mockResolvedValue([
      // set as 500 GEL while GEL was the default → 185.19 USD now
      { id: 'cat-gel', monthlyLimit: 500, limitCurrency: 'GEL' },
      // legacy row without a currency → read as the default (USD)
      { id: 'cat-legacy', monthlyLimit: 500, limitCurrency: null },
    ])
    mockPrisma.transaction.findMany.mockResolvedValue([
      { categoryId: 'cat-gel', amount: 200, currency: 'USD' },
      { categoryId: 'cat-legacy', amount: 200, currency: 'USD' },
    ])

    const { statuses } = await computeCategorySpendStatuses('user-1', new Date('2026-12-12'))

    const byId = new Map(statuses.map((s) => [s.categoryId, s]))
    expect(byId.get('cat-gel')).toMatchObject({ limit: 185.19, level: 'over' })
    expect(byId.get('cat-legacy')).toMatchObject({ limit: 500, level: 'ok' })
  })
})
