import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockPlanView, mockCtx } = vi.hoisted(() => ({
  mockPrisma: {
    monthlyPlan: { findUnique: vi.fn() },
    goal: { findMany: vi.fn() },
  },
  mockPlanView: vi.fn(),
  mockCtx: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/plan-view', () => ({ buildPlanView: mockPlanView }))
vi.mock('@/lib/services/spend-status-service', () => ({ getCurrencyContext: mockCtx }))

import { assessAffordability, checkAffordabilityForUser, type AffordabilityGoal } from './affordability'

const goal = (over: Partial<AffordabilityGoal>): AffordabilityGoal => ({
  id: 'g',
  name: 'Goal',
  saved: 0,
  monthlyContribution: null,
  priority: 2,
  ...over,
})

describe('assessAffordability — the three spec scenarios', () => {
  const goals = [
    goal({ id: 'tech', name: 'Tech', saved: 400, monthlyContribution: 100, priority: 2 }),
    goal({ id: 'trip', name: 'Trip', saved: 300, monthlyContribution: 150, priority: 3 }),
  ]

  it('fits in what is left of Safe-to-Spend', () => {
    const r = assessAffordability({ amount: 800, freeRemaining: 1000, monthlyFree: 600, goals })
    expect(r.verdict).toBe('fits_free')
    expect(r.freeAfter).toBe(200)
    expect(r.shortfall).toBe(0)
    expect(r.options).toEqual([{ kind: 'buy_now_from_free', freeAfter: 200 }])
  })

  it('fits with goal money — least important goal first, with the delay each goal takes', () => {
    const r = assessAffordability({ amount: 800, freeRemaining: 300, monthlyFree: 250, goals })
    expect(r.verdict).toBe('fits_with_goal_money')
    expect(r.shortfall).toBe(500)
    expect(r.goalMoneyAvailable).toBe(700)
    expect(r.options).toEqual([
      {
        kind: 'buy_now_with_goal_money',
        fromFree: 300,
        fromGoals: [
          { goalId: 'trip', name: 'Trip', amount: 300, delayMonths: 2 },
          { goalId: 'tech', name: 'Tech', amount: 200, delayMonths: 2 },
        ],
      },
      { kind: 'wait', months: 2, savePerMonth: 250 },
    ])
  })

  it('does not fit — only the wait option remains', () => {
    const r = assessAffordability({ amount: 2000, freeRemaining: 100, monthlyFree: 400, goals })
    expect(r.verdict).toBe('does_not_fit')
    expect(r.shortfall).toBe(1900)
    expect(r.options).toEqual([{ kind: 'wait', months: 5, savePerMonth: 400 }])
  })
})

describe('assessAffordability — edge cases', () => {
  it('treats a missing plan as no free money and offers no wait without a saving pace', () => {
    const r = assessAffordability({ amount: 50, freeRemaining: null, monthlyFree: 0, goals: [] })
    expect(r.verdict).toBe('does_not_fit')
    expect(r.freeRemaining).toBe(0)
    expect(r.options).toEqual([])
  })

  it('a goal without a monthly contribution has no delay estimate; empty goals are skipped', () => {
    const r = assessAffordability({
      amount: 150,
      freeRemaining: 100,
      monthlyFree: 0,
      goals: [goal({ id: 'a', saved: 0, priority: 9 }), goal({ id: 'b', saved: 80, priority: 2 })],
    })
    expect(r.options).toEqual([
      { kind: 'buy_now_with_goal_money', fromFree: 100, fromGoals: [{ goalId: 'b', name: 'Goal', amount: 50, delayMonths: null }] },
    ])
  })

  it('never reports negative free money', () => {
    expect(assessAffordability({ amount: 10, freeRemaining: -40, monthlyFree: 0, goals: [] }).freeRemaining).toBe(0)
  })
})

describe('checkAffordabilityForUser', () => {
  const NOW = new Date('2026-12-12T12:00:00Z')

  beforeEach(() => {
    vi.clearAllMocks()
    mockCtx.mockResolvedValue({ defaultCurrency: 'GEL', usdRate: { code: 'USD', rate: 2.7 }, eurRate: null })
  })

  it('uses this month\'s Safe-to-Spend and non-reserve goal savings, converted to the default currency', async () => {
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue({ id: 'plan-1' })
    mockPlanView.mockResolvedValue({
      safeToSpendMonth: 500,
      plan: { currency: 'GEL', safeToSpend: 700, status: 'CONFIRMED' },
    })
    mockPrisma.goal.findMany.mockResolvedValue([
      {
        id: 'g1',
        name: 'Laptop',
        currency: 'USD',
        targetAmount: 1000,
        targetDate: null,
        monthlyContribution: 50,
        priority: 2,
        contributions: [{ amount: 100 }],
      },
    ])

    const r = await checkAffordabilityForUser('user-1', { amount: 300, currency: 'USD' }, NOW)

    expect(mockPrisma.monthlyPlan.findUnique).toHaveBeenCalledWith({
      where: { userId_month: { userId: 'user-1', month: '2026-12' } },
      select: { id: true },
    })
    expect(mockPlanView).toHaveBeenCalledWith('user-1', 'plan-1', NOW)
    const goalQuery = mockPrisma.goal.findMany.mock.calls[0][0]
    expect(goalQuery.where).toEqual({ userId: 'user-1', isEmergencyFund: false, status: { in: ['ACTIVE', 'PAUSED', 'ACHIEVED'] } })

    // 300 USD = 810 GEL; free 500 → shortfall 310 > the laptop goal's 100 USD = 270 GEL.
    expect(r.amount).toBe(810)
    expect(r.goalMoneyAvailable).toBe(270)
    expect(r.verdict).toBe('does_not_fit')
    expect(r.options).toEqual([{ kind: 'wait', months: 1, savePerMonth: 700 }])
    expect(r).toMatchObject({
      currency: 'GEL',
      requested: { amount: 300, currency: 'USD' },
      month: '2026-12',
      planStatus: 'CONFIRMED',
      reserveExcluded: true,
    })
  })

  it('works without a plan for the month and defaults the currency', async () => {
    mockPrisma.monthlyPlan.findUnique.mockResolvedValue(null)
    mockPrisma.goal.findMany.mockResolvedValue([])
    const r = await checkAffordabilityForUser('user-1', { amount: 40 }, NOW)
    expect(mockPlanView).not.toHaveBeenCalled()
    expect(r.planStatus).toBeNull()
    expect(r.requested).toEqual({ amount: 40, currency: 'GEL' })
    expect(r.verdict).toBe('does_not_fit')
  })
})
