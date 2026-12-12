import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    goalContribution: { findMany: vi.fn() },
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import { excludeTransactionIds, findGoalWithdrawalTransactionIds } from './goal-withdrawals'

const USER_ID = 'user-1'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('findGoalWithdrawalTransactionIds', () => {
  it("queries only the user's ledger-linked withdrawals (negative contributions), not date-bounded", async () => {
    mockPrisma.goalContribution.findMany.mockResolvedValue([])

    await findGoalWithdrawalTransactionIds(USER_ID)

    expect(mockPrisma.goalContribution.findMany).toHaveBeenCalledWith({
      where: { goal: { userId: USER_ID }, amount: { lt: 0 }, transactionId: { not: null } },
      select: { transactionId: true, amount: true },
    })
  })

  it('returns the linked transaction ids of withdrawals', async () => {
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { transactionId: 'tx-wd-1', amount: -300 },
      { transactionId: 'tx-wd-2', amount: -50.5 },
    ])

    expect(await findGoalWithdrawalTransactionIds(USER_ID)).toEqual(['tx-wd-1', 'tx-wd-2'])
  })

  it('skips contributions (positive), unlinked rows and duplicate ids defensively', async () => {
    mockPrisma.goalContribution.findMany.mockResolvedValue([
      { transactionId: 'tx-contrib', amount: 300 },
      { transactionId: null, amount: -100 },
      { transactionId: 'tx-wd', amount: -200 },
      { transactionId: 'tx-wd', amount: -200 },
    ])

    expect(await findGoalWithdrawalTransactionIds(USER_ID)).toEqual(['tx-wd'])
  })

  it('returns an empty list when the user never withdrew', async () => {
    mockPrisma.goalContribution.findMany.mockResolvedValue([])

    expect(await findGoalWithdrawalTransactionIds(USER_ID)).toEqual([])
  })
})

describe('excludeTransactionIds', () => {
  it('builds a notIn filter for the given ids', () => {
    expect(excludeTransactionIds(['tx-1', 'tx-2'])).toEqual({ id: { notIn: ['tx-1', 'tx-2'] } })
  })

  it('adds no filter when there is nothing to exclude', () => {
    expect(excludeTransactionIds([])).toEqual({})
  })
})
