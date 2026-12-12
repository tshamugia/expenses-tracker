import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrencyRate } from '@/lib/services/currency'
import type { CurrencyContext } from '@/lib/services/spend-status-service'

const { mockPrisma, mockForecast, mockContext } = vi.hoisted(() => ({
  mockForecast: vi.fn(),
  mockContext: vi.fn(),
  mockPrisma: {
    expense: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    transaction: { findMany: vi.fn() },
    debtScheduleItem: { findMany: vi.fn() },
    goal: { findMany: vi.fn() },
    monthlyPlan: { findUnique: vi.fn() },
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/income-forecast-service', () => ({
  computeIncomeForecastForUser: mockForecast,
}))
vi.mock('@/lib/services/spend-status-service', () => ({
  getCurrencyContext: mockContext,
}))

import { gatherPlanInput } from './plan-input'

const USER_ID = 'user-1'
const MONTH = '2026-09' // asOf defaults to 2026-09-01

function rate(code: string, value: number): CurrencyRate {
  return {
    code,
    quantity: 1,
    rateFormated: String(value),
    diffFormated: '0',
    rate: value,
    name: code,
    diff: 0,
    date: '2026-09-01',
    validFromDate: '2026-09-01',
  }
}

// 1 USD = 2.7 GEL, 1 EUR = 3 GEL
const GEL_CTX: CurrencyContext = {
  defaultCurrency: 'GEL',
  usdRate: rate('USD', 2.7),
  eurRate: rate('EUR', 3),
}

type GoalRow = {
  id: string
  name: string
  targetAmount: number
  currency: string
  targetDate: Date | null
  monthlyContribution: number | null
  priority: number
  isEmergencyFund: boolean
  status: 'ACTIVE' | 'ACHIEVED'
  contributions: { amount: number; date?: Date }[]
}

// Contributions without a date are treated as made before the planned month.
const BEFORE_MONTH = new Date(2026, 7, 15) // 15 Aug 2026
const IN_MONTH = new Date(2026, 8, 10) // 10 Sep 2026

function goal(partial: Partial<GoalRow>): GoalRow {
  const { contributions = [], ...rest } = partial
  return {
    id: 'g',
    name: 'Goal',
    targetAmount: 0,
    currency: 'GEL',
    targetDate: null,
    monthlyContribution: null,
    priority: 2,
    isEmergencyFund: false,
    status: 'ACTIVE',
    ...rest,
    contributions: contributions.map((c) => ({ date: BEFORE_MONTH, ...c })),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockContext.mockResolvedValue(GEL_CTX)
  mockForecast.mockResolvedValue({
    forecast: {
      stableTotal: 4000,
      variableEstimate: 0,
      total: 4000,
      method: 'no_history',
      monthsOfHistory: 0,
    },
    context: GEL_CTX,
  })
  mockPrisma.expense.findMany.mockResolvedValue([])
  mockPrisma.category.findMany.mockResolvedValue([])
  mockPrisma.transaction.findMany.mockResolvedValue([])
  mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
  mockPrisma.goal.findMany.mockResolvedValue([])
  mockPrisma.monthlyPlan.findUnique.mockResolvedValue(null)
})

describe('gatherPlanInput — goal currency conversion', () => {
  it('converts a USD goal target to the default currency ($3,000 over 10 months → 810₾/month, not 300₾)', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      goal({
        id: 'g-car',
        name: 'Car',
        targetAmount: 3000,
        currency: 'USD',
        targetDate: new Date(2027, 6, 1), // 10 calendar months after 2026-09-01
      }),
    ])

    const { input, currency } = await gatherPlanInput(USER_ID, MONTH)

    expect(currency).toBe('GEL')
    expect(input.goals).toEqual([
      {
        goalId: 'g-car',
        label: 'Car',
        monthlyContribution: 810, // 3000 × 2.7 ÷ 10
        remaining: 8100,
        priority: 2,
      },
    ])
  })

  it('converts saved contributions and the stored pace with the target', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      goal({
        id: 'g-laptop',
        name: 'Laptop',
        targetAmount: 1000,
        currency: 'USD',
        monthlyContribution: 100, // no deadline → stored pace drives the plan
        contributions: [{ amount: 200 }, { amount: 100 }],
      }),
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    // target 2700₾ − saved 810₾ = 1890₾ remaining; pace $100 → 270₾
    // (unconverted it would have been remaining 700, pace 100)
    expect(input.goals[0]).toMatchObject({ remaining: 1890, monthlyContribution: 270 })
  })

  it('converts the emergency-fund reserve kept in a foreign currency', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      goal({
        id: 'g-res',
        name: 'Reserve',
        targetAmount: 500,
        currency: 'EUR',
        monthlyContribution: 50,
        priority: 1,
        isEmergencyFund: true,
        contributions: [{ amount: 100 }],
      }),
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    // target 1500₾ − saved 300₾ = 1200₾; pace €50 → 150₾
    expect(input.reserve).toEqual({
      goalId: 'g-res',
      label: 'Reserve',
      monthlyContribution: 150,
      remaining: 1200,
    })
    expect(input.goals).toEqual([])
  })

  it('measures the month requirement from the start-of-month balance (issue #27)', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      goal({
        id: 'g-car',
        name: 'Car',
        targetAmount: 3000,
        targetDate: new Date(2026, 11, 1), // 3 calendar months from Sep
        contributions: [{ amount: 750, date: IN_MONTH }],
      }),
    ])

    // Regenerated mid-month, after the 750 contribution
    const { input } = await gatherPlanInput(USER_ID, MONTH, new Date(2026, 8, 12))

    // Still 3000 ÷ 3 = 1000 this month, not (3000 − 750) ÷ 3 = 750
    expect(input.goals[0]).toMatchObject({ monthlyContribution: 1000, remaining: 3000 })
  })

  it('counts contributions from earlier months toward the requirement', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      goal({
        id: 'g-car',
        name: 'Car',
        targetAmount: 3000,
        targetDate: new Date(2026, 11, 1),
        contributions: [{ amount: 600, date: BEFORE_MONTH }, { amount: 750, date: IN_MONTH }],
      }),
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    expect(input.goals[0]).toMatchObject({ monthlyContribution: 800, remaining: 2400 })
  })

  it('keeps a goal completed inside the month in the plan', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      goal({
        id: 'g-done',
        name: 'Phone',
        targetAmount: 1000,
        status: 'ACHIEVED',
        targetDate: new Date(2026, 8, 30),
        contributions: [{ amount: 400, date: BEFORE_MONTH }, { amount: 600, date: IN_MONTH }],
      }),
      goal({
        id: 'g-old',
        name: 'Old',
        targetAmount: 500,
        status: 'ACHIEVED',
        contributions: [{ amount: 500, date: BEFORE_MONTH }],
      }),
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    expect(input.goals).toHaveLength(1)
    expect(input.goals[0]).toMatchObject({ goalId: 'g-done', monthlyContribution: 600 })
  })

  it('leaves goals already in the default currency untouched', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      goal({
        id: 'g-trip',
        name: 'Trip',
        targetAmount: 1200,
        currency: 'GEL',
        monthlyContribution: 150,
        contributions: [{ amount: 300 }],
      }),
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    expect(input.goals[0]).toMatchObject({ remaining: 900, monthlyContribution: 150 })
  })

  it('converts into a non-GEL default currency', async () => {
    const usdCtx: CurrencyContext = { ...GEL_CTX, defaultCurrency: 'USD' }
    mockContext.mockResolvedValue(usdCtx)
    mockPrisma.goal.findMany.mockResolvedValue([
      goal({
        id: 'g-sofa',
        name: 'Sofa',
        targetAmount: 2700, // ₾ → $1,000
        currency: 'GEL',
        targetDate: new Date(2026, 11, 1), // 3 months after 2026-09-01
        contributions: [{ amount: 540 }], // ₾ → $200
      }),
    ])

    const { input, currency } = await gatherPlanInput(USER_ID, MONTH)

    expect(currency).toBe('USD')
    // remaining $800 ÷ 3 months
    expect(input.goals[0]).toMatchObject({ remaining: 800, monthlyContribution: 266.67 })
  })
})

describe('gatherPlanInput — reserve pace (issue #25)', () => {
  it('plans the reserve at the default pace when no pace is stored', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      {
        ...goal({
          id: 'g-res',
          name: 'Reserve',
          targetAmount: 3000,
          priority: 1,
          isEmergencyFund: true,
          contributions: [{ amount: 500 }],
        }),
        reserveStage: 1,
      },
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    // 1-month reserve of 3000₾ filled over 3 months → 1000₾/mo; 2500₾ left
    expect(input.reserve).toEqual({
      goalId: 'g-res',
      label: 'Reserve',
      monthlyContribution: 1000,
      remaining: 2500,
    })
  })

  it('spreads the 3-month reserve over 12 months', async () => {
    mockPrisma.goal.findMany.mockResolvedValue([
      {
        ...goal({
          id: 'g-res',
          name: 'Reserve',
          targetAmount: 9000,
          priority: 1,
          isEmergencyFund: true,
          contributions: [{ amount: 3000 }],
        }),
        reserveStage: 3,
      },
    ])

    const { input } = await gatherPlanInput(USER_ID, MONTH)

    expect(input.reserve).toMatchObject({ monthlyContribution: 750, remaining: 6000 })
  })
})
