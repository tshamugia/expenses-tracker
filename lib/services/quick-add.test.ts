import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockNotify, mockStatus } = vi.hoisted(() => ({
  mockPrisma: {
    category: { findFirst: vi.fn() },
    transaction: { create: vi.fn() },
  },
  mockNotify: vi.fn(),
  mockStatus: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/notification-service', () => ({
  notifyCategoryLimitThreshold: mockNotify,
}))
vi.mock('@/lib/services/spend-status-service', () => ({
  computeSingleCategoryStatus: mockStatus,
}))

import { addExpenseTransaction } from './quick-add'

const USER_ID = 'user-1'
const CATEGORY = { id: 'cat-1', userId: USER_ID, categoryName: 'Food' }

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.category.findFirst.mockResolvedValue(CATEGORY)
  mockPrisma.transaction.create.mockImplementation(async ({ data }) => ({ id: 'tx-1', ...data }))
  mockStatus.mockResolvedValue({
    status: null,
    context: { defaultCurrency: 'GEL', usdRate: null, eurRate: null },
  })
})

describe('addExpenseTransaction — entrySource', () => {
  it('defaults to MANUAL (app quick-add)', async () => {
    const result = await addExpenseTransaction(USER_ID, { amount: 18, categoryId: 'cat-1' })

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'EXPENSE', amount: 18, entrySource: 'MANUAL' }),
    })
  })

  it('records the given source (CLAUDE from the MCP server)', async () => {
    const result = await addExpenseTransaction(
      USER_ID,
      { amount: 18, categoryId: 'cat-1', description: 'Lunch' },
      'CLAUDE'
    )

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ description: 'Lunch', entrySource: 'CLAUDE' }),
    })
    if (result.ok) expect(result.data.transaction.entrySource).toBe('CLAUDE')
  })
})
