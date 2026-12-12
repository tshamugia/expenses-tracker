import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSchedule } from './amortization'

const { mockPrisma, mockContext } = vi.hoisted(() => ({
  mockPrisma: {
    goal: { findMany: vi.fn() },
    debt: { findMany: vi.fn() },
    monthClose: { findMany: vi.fn() },
    monthlyPlan: { findUnique: vi.fn() },
  },
  mockContext: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({ getCurrencyContext: mockContext }))

import { buildDashboardData, computeStabilityProgress } from './plan-view'

const USER = 'user-1'
const NOW = new Date('2026-09-10T12:00:00Z')
const decimal = (n: number) => ({ toString: () => String(n), valueOf: () => n })

// A 10,000 GEL loan over 24 months with the first 3 installments paid.
const PAID_COUNT = 3
const schedule = buildSchedule({
  principal: 10000,
  annualRatePct: 18,
  termMonths: 24,
  firstPaymentDate: new Date(2026, 6, 15),
})
// Balance after the last paid installment — what the Debts page shows.
const EXPECTED_REMAINING = schedule[PAID_COUNT - 1].remainingPrincipal

const scheduleRows = schedule.map((row) => ({
  id: `item-${row.seq}`,
  debtId: 'debt-1',
  seq: row.seq,
  dueDate: row.dueDate,
  payment: decimal(row.payment),
  interestPart: decimal(row.interestPart),
  principalPart: decimal(row.principalPart),
  remainingPrincipal: decimal(row.remainingPrincipal),
  paid: row.seq <= PAID_COUNT,
  paidAt: null,
  paidAmount: null,
  transactionId: null,
}))

const debt = (overrides: Record<string, unknown> = {}) => ({
  id: 'debt-1',
  userId: USER,
  name: 'Bank loan',
  principal: decimal(10000),
  annualRatePct: decimal(18),
  termMonths: 24,
  monthlyPayment: decimal(schedule[0].payment),
  currency: 'GEL',
  firstPaymentDate: new Date(2026, 6, 15),
  status: 'ACTIVE',
  createdAt: NOW,
  updatedAt: NOW,
  schedule: scheduleRows,
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockContext.mockResolvedValue({ defaultCurrency: 'GEL', usdRate: null, eurRate: null })
  mockPrisma.goal.findMany.mockResolvedValue([])
  mockPrisma.monthClose.findMany.mockResolvedValue([])
  mockPrisma.monthlyPlan.findUnique.mockResolvedValue(null)
  mockPrisma.debt.findMany.mockResolvedValue([debt()])
})

describe('computeStabilityProgress — remaining debt (issue #17)', () => {
  it('uses the unpaid principal, not the last schedule row (always 0)', async () => {
    expect(EXPECTED_REMAINING).toBeGreaterThan(8000)

    const s = await computeStabilityProgress(USER, NOW)

    expect(s.debtFree.remaining).toBe(EXPECTED_REMAINING)
    expect(s.netPosition).toBe(-EXPECTED_REMAINING)
    expect(s.debtFree.paidOrSavedPct).toBeGreaterThan(0)
    expect(s.debtFree.paidOrSavedPct).toBeLessThan(100)
  })

  it('does not depend on the order the schedule rows come back in', async () => {
    mockPrisma.debt.findMany.mockResolvedValue([debt({ schedule: [...scheduleRows].reverse() })])

    const s = await computeStabilityProgress(USER, NOW)

    expect(s.debtFree.remaining).toBe(EXPECTED_REMAINING)
  })

  it('falls back to the starting principal when a debt has no schedule rows', async () => {
    mockPrisma.debt.findMany.mockResolvedValue([debt({ schedule: [] })])

    const s = await computeStabilityProgress(USER, NOW)

    expect(s.debtFree.remaining).toBe(10000)
  })
})

describe('buildDashboardData — remaining debt (issue #17)', () => {
  it('reports the unpaid principal as the total remaining debt', async () => {
    const d = await buildDashboardData(USER, NOW)

    expect(d.debts.totalRemainingPrincipal).toBe(EXPECTED_REMAINING)
    expect(d.stability.netPosition).toBe(-EXPECTED_REMAINING)
    expect(d.debts.nextPayment).toMatchObject({
      debtId: 'debt-1',
      dueDate: schedule[PAID_COUNT].dueDate,
      amount: schedule[PAID_COUNT].payment,
    })
  })

  it('reports 0 once every installment is paid', async () => {
    mockPrisma.debt.findMany.mockResolvedValue([
      debt({ schedule: scheduleRows.map((r) => ({ ...r, paid: true })) }),
    ])

    const d = await buildDashboardData(USER, NOW)

    expect(d.debts.totalRemainingPrincipal).toBe(0)
    expect(d.debts.nextPayment).toBeNull()
  })
})
