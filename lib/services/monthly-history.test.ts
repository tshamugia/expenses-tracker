import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockCtx } = vi.hoisted(() => ({
  mockPrisma: { monthlyPlan: { findMany: vi.fn() } },
  mockCtx: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({ getCurrencyContext: mockCtx }))

import { getMonthlyHistoryForUser, summarizeHistory } from './monthly-history'

const m = (verdict: string, netChange: number, over: Record<string, unknown> = {}) => ({
  verdict,
  netChange,
  completionPct: 80,
  actualIncome: 3000,
  setAside: { required: 500, actual: 500, achieved: true },
  ...over,
})

describe('summarizeHistory', () => {
  it('counts verdicts and averages the window', () => {
    const t = summarizeHistory([
      m('FORWARD', 300),
      m('BACK', -100, { completionPct: 60, actualIncome: null, setAside: { required: 1, actual: 0, achieved: false } }),
      m('FORWARD', 500, { completionPct: 100, actualIncome: 3500 }),
    ])
    expect(t).toEqual({
      months: 3,
      verdicts: { FORWARD: 2, BACK: 1, FLAT: 0 },
      achievedMonths: 2,
      avgCompletionPct: 80,
      totalNetChange: 700,
      avgNetChange: 233.33,
      avgActualIncome: 3250,
      direction: 'improving',
    })
  })

  it('detects worsening and steady months and needs two months for a direction', () => {
    expect(summarizeHistory([m('FORWARD', 400), m('FLAT', 0)]).direction).toBe('worsening')
    expect(summarizeHistory([m('FORWARD', 400), m('FORWARD', 410)]).direction).toBe('steady')
    expect(summarizeHistory([m('FORWARD', 400)]).direction).toBeNull()
    expect(summarizeHistory([])).toMatchObject({ months: 0, avgNetChange: null, direction: null })
  })
})

describe('getMonthlyHistoryForUser', () => {
  const close = (over: Record<string, unknown> = {}) => ({
    completionPct: 90,
    verdict: 'FORWARD',
    netChange: 100,
    plannedNetChange: 120,
    debtPrincipalDelta: 80,
    reserveDelta: 20,
    goalsDelta: 10,
    newDebt: 0,
    withdrawals: 10,
    requiredSetAside: 30,
    actualSetAside: 30,
    achieved: true,
    conclusions: [{ type: 'raise_limit' }],
    closedAt: new Date('2026-11-30T20:00:00Z'),
    ...over,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockCtx.mockResolvedValue({ defaultCurrency: 'GEL', usdRate: { code: 'USD', rate: 2.5 }, eurRate: null })
  })

  it('reads only the user\'s closed months, newest N, and returns them oldest first', async () => {
    mockPrisma.monthlyPlan.findMany.mockResolvedValue([
      {
        month: '2026-11',
        currency: 'GEL',
        forecastIncome: 3000,
        actualIncome: 3200,
        safeToSpend: 600,
        close: close(),
        allocations: [
          { kind: 'DEBT', planned: 500, actual: 500 },
          { kind: 'DEBT', planned: 200, actual: 150 },
          { kind: 'GOAL', planned: 100, actual: null },
        ],
      },
      {
        month: '2026-10',
        currency: 'USD',
        forecastIncome: 1000,
        actualIncome: null,
        safeToSpend: 200,
        close: close({ verdict: 'BACK', netChange: -40, achieved: false }),
        allocations: [],
      },
    ])

    const h = await getMonthlyHistoryForUser('user-1', 2)

    expect(mockPrisma.monthlyPlan.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', status: 'CLOSED', close: { isNot: null } },
      include: { close: true, allocations: { select: { kind: true, planned: true, actual: true } } },
      orderBy: { month: 'desc' },
      take: 2,
    })
    expect(h.months.map((x) => x.month)).toEqual(['2026-10', '2026-11'])
    const nov = h.months[1]
    expect(nov.byKind).toEqual({ DEBT: { planned: 700, actual: 650 }, GOAL: { planned: 100, actual: null } })
    expect(nov.components).toEqual({ debtPrincipalPaid: 80, reserveDelta: 20, goalsDelta: 10, newDebt: 0, withdrawals: 10 })
    expect(nov.setAside).toEqual({ required: 30, actual: 30, achieved: true })
    expect(h.months[0].currency).toBe('USD')
    // Trend in GEL: Oct −40 USD = −100 GEL, Nov +100 GEL.
    expect(h.currency).toBe('GEL')
    expect(h.trend.totalNetChange).toBe(0)
    expect(h.trend.verdicts).toEqual({ FORWARD: 1, BACK: 1, FLAT: 0 })
    expect(h.trend.direction).toBe('improving')
  })

  it('clamps the window to 1–24 months (default 3)', async () => {
    mockPrisma.monthlyPlan.findMany.mockResolvedValue([])
    await getMonthlyHistoryForUser('user-1')
    await getMonthlyHistoryForUser('user-1', 99)
    await getMonthlyHistoryForUser('user-1', 0)
    expect(mockPrisma.monthlyPlan.findMany.mock.calls.map((c) => c[0].take)).toEqual([3, 24, 1])
  })
})
