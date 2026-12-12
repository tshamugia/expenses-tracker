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

type TxArgs = { where: { type: string } }
function expenses(rows: Array<Record<string, unknown>>) {
  mockPrisma.transaction.findMany.mockImplementation(async (args: TxArgs) =>
    args.where.type === 'EXPENSE' ? rows : []
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.transaction.findMany.mockResolvedValue([])
  mockPrisma.category.findMany.mockResolvedValue([])
  mockPrisma.goalContribution.findMany.mockResolvedValue([])
  mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
  mockPrisma.debt.findMany.mockResolvedValue([])
})

describe('gatherMonthActuals — early debt repayments', () => {
  it('counts a linked lump sum as principal repaid, not discretionary spend', async () => {
    expenses([
      { id: 'tx-coffee', amount: 30, currency: 'GEL', categoryId: null, expenseId: null, prepaidDebtId: null },
      { id: 'tx-lump', amount: 2000, currency: 'GEL', categoryId: null, expenseId: null, prepaidDebtId: 'debt-1' },
    ])

    const actuals = await gatherMonthActuals('user-1', monthStart, monthEnd, GEL_CTX)

    expect(actuals.discretionarySpent).toBe(30)
    expect(actuals.debtPrincipalPaidTotal).toBe(2000)
    expect(actuals.debtPrincipalByDebt.get('debt-1')).toBe(2000)
    expect(actuals.debtPaidByDebt.get('debt-1')).toBe(2000)
  })

  it('adds the lump sum on top of the installments of that debt', async () => {
    expenses([
      { id: 'tx-inst', amount: 249.62, currency: 'GEL', categoryId: null, expenseId: null, prepaidDebtId: null },
      { id: 'tx-lump', amount: 1000, currency: 'GEL', categoryId: null, expenseId: null, prepaidDebtId: 'debt-1' },
    ])
    mockPrisma.debtScheduleItem.findMany.mockResolvedValue([
      {
        debtId: 'debt-1',
        principalPart: 174.62,
        payment: 249.62,
        paidAmount: 249.62,
        transactionId: 'tx-inst',
        debt: { currency: 'GEL' },
      },
    ])

    const actuals = await gatherMonthActuals('user-1', monthStart, monthEnd, GEL_CTX)

    expect(actuals.discretionarySpent).toBe(0)
    expect(actuals.debtPrincipalPaidTotal).toBe(1174.62)
    expect(actuals.debtPaidByDebt.get('debt-1')).toBe(1249.62)
  })

  it('does not double count an entry that already settles an installment', async () => {
    expenses([
      { id: 'tx-payoff', amount: 3000, currency: 'GEL', categoryId: null, expenseId: null, prepaidDebtId: 'debt-1' },
    ])
    mockPrisma.debtScheduleItem.findMany.mockResolvedValue([
      {
        debtId: 'debt-1',
        principalPart: 3000,
        payment: 3000,
        paidAmount: 3000,
        transactionId: 'tx-payoff',
        debt: { currency: 'GEL' },
      },
    ])

    const actuals = await gatherMonthActuals('user-1', monthStart, monthEnd, GEL_CTX)

    expect(actuals.debtPrincipalPaidTotal).toBe(3000)
    expect(actuals.debtPaidByDebt.get('debt-1')).toBe(3000)
  })

  it('leaves an unlinked entry (booked before the link existed) as it was', async () => {
    expenses([{ id: 'tx-old', amount: 500, currency: 'GEL', categoryId: null, expenseId: null }])

    const actuals = await gatherMonthActuals('user-1', monthStart, monthEnd, GEL_CTX)

    expect(actuals.discretionarySpent).toBe(500)
    expect(actuals.debtPrincipalPaidTotal).toBe(0)
  })
})
