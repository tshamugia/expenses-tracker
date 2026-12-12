import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrencyContext } from '@/lib/services/spend-status-service'

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    incomeSource: { findMany: vi.fn() },
    transaction: { findMany: vi.fn(), count: vi.fn() },
    goalContribution: { findMany: vi.fn() },
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({
  getCurrencyContext: vi.fn(),
}))

import { computeIncomeForecastForUser } from './income-forecast-service'

const USER_ID = 'user-1'
const CTX: CurrencyContext = { defaultCurrency: 'GEL', usdRate: null, eurRate: null }
const NOW = new Date(2026, 8, 15) // mid-September 2026 → history window Mar–Aug

type LedgerRow = { id: string; amount: number; currency: string; date: Date }
type TxWhere = {
  id?: { notIn: string[] }
  date?: { gte?: Date; lt?: Date }
}

/**
 * In-memory stand-in for the variable-income ledger (INCOME with no source or a
 * VARIABLE source): honours the date window and the id exclusion the service
 * passes, so the test checks what the forecast actually reads.
 */
function useLedger(rows: LedgerRow[]) {
  const matches = (where: TxWhere) => {
    const excluded = new Set(where.id?.notIn ?? [])
    return rows.filter(
      (t) =>
        !excluded.has(t.id) &&
        (where.date?.gte === undefined || t.date >= where.date.gte) &&
        (where.date?.lt === undefined || t.date < where.date.lt)
    )
  }
  mockPrisma.transaction.findMany.mockImplementation(async ({ where }: { where: TxWhere }) =>
    matches(where).sort((a, b) => a.date.getTime() - b.date.getTime())
  )
  mockPrisma.transaction.count.mockImplementation(
    async ({ where }: { where: TxWhere }) => matches(where).length
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.incomeSource.findMany.mockResolvedValue([])
  mockPrisma.goalContribution.findMany.mockResolvedValue([])
})

describe('computeIncomeForecastForUser — goal withdrawals (issue #20)', () => {
  const freelance: LedgerRow[] = [
    { id: 'tx-jun', amount: 1000, currency: 'GEL', date: new Date(2026, 5, 10) },
    { id: 'tx-jul', amount: 1000, currency: 'GEL', date: new Date(2026, 6, 10) },
    { id: 'tx-aug', amount: 1000, currency: 'GEL', date: new Date(2026, 7, 10) },
  ]

  it('baseline: three months of 1000 freelance income → 750 (average × 0.75)', async () => {
    useLedger(freelance)

    const { forecast } = await computeIncomeForecastForUser(USER_ID, NOW, CTX)

    expect(forecast).toMatchObject({
      variableEstimate: 750,
      method: 'average_discounted',
      monthsOfHistory: 3,
    })
  })

  it('does not let a goal withdrawal (ledgered as source-less INCOME) raise the forecast', async () => {
    // A 2000 withdrawal from a goal in August, mirrored into the ledger as INCOME
    useLedger([
      ...freelance,
      { id: 'tx-wd', amount: 2000, currency: 'GEL', date: new Date(2026, 7, 20) },
    ])
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { transactionId: 'tx-wd', amount: -2000 },
    ])

    const { forecast } = await computeIncomeForecastForUser(USER_ID, NOW, CTX)

    // Same as the baseline; counting the withdrawal would give 1000 (historical_min)
    expect(forecast).toMatchObject({
      variableEstimate: 750,
      method: 'average_discounted',
      monthsOfHistory: 3,
    })
    const historyQuery = mockPrisma.transaction.findMany.mock.calls[0][0]
    expect(historyQuery.where.id).toEqual({ notIn: ['tx-wd'] })
  })

  it('does not let an old withdrawal stretch the history window either', async () => {
    // The only "variable" entry is a withdrawal older than the 6-month window
    useLedger([{ id: 'tx-old-wd', amount: 500, currency: 'GEL', date: new Date(2026, 0, 10) }])
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { transactionId: 'tx-old-wd', amount: -500 },
    ])

    const { forecast } = await computeIncomeForecastForUser(USER_ID, NOW, CTX)

    expect(forecast).toMatchObject({ variableEstimate: 0, method: 'no_history', monthsOfHistory: 0 })
    const olderCountQuery = mockPrisma.transaction.count.mock.calls[0][0]
    expect(olderCountQuery.where.id).toEqual({ notIn: ['tx-old-wd'] })
  })
})
