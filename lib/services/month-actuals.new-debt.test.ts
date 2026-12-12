import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrencyContext } from '@/lib/services/spend-status-service'

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    transaction: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    goalContribution: { findMany: vi.fn() },
    debtScheduleItem: { findMany: vi.fn() },
    debt: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import { gatherMonthActuals } from './month-actuals'

const monthStart = new Date(2026, 8, 1)
const monthEnd = new Date(2026, 8, 30, 23, 59, 59)
const GEL_CTX: CurrencyContext = { defaultCurrency: 'GEL', usdRate: null, eurRate: null }

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.transaction.findMany.mockResolvedValue([])
  mockPrisma.category.findMany.mockResolvedValue([])
  mockPrisma.goalContribution.findMany.mockResolvedValue([])
  mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
  mockPrisma.debt.findMany.mockResolvedValue([])
})

describe('gatherMonthActuals — new debt', () => {
  it('counts only loans taken this month, not loans the user already had', async () => {
    mockPrisma.debt.findMany.mockResolvedValue([{ principal: 3000, currency: 'GEL' }])

    const actuals = await gatherMonthActuals('user-1', monthStart, monthEnd, GEL_CTX)

    expect(mockPrisma.debt.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', preExisting: false, createdAt: { gte: monthStart, lte: monthEnd } },
      select: { principal: true, currency: true },
    })
    expect(actuals.newDebtPrincipal).toBe(3000)
  })
})
