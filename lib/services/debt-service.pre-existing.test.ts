import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockRegeneratePlan } = vi.hoisted(() => ({
  mockRegeneratePlan: vi.fn(),
  mockPrisma: {
    debt: { create: vi.fn() },
    debtScheduleItem: { createMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({ getCurrencyContext: vi.fn() }))
vi.mock('@/lib/services/notification-service', () => ({ notifyDebtPaidOff: vi.fn() }))
vi.mock('@/lib/services/plan-generation', () => ({ regenerateCurrentPlan: mockRegeneratePlan }))

import { createDebtForUser } from './debt-service'

const base = {
  name: 'Car loan',
  principal: 8000,
  annualRatePct: 12,
  firstPaymentDate: new Date(2026, 9, 5),
  termMonths: 36,
}

beforeEach(() => {
  vi.clearAllMocks()
  mockRegeneratePlan.mockResolvedValue(true)
  mockPrisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(mockPrisma))
  mockPrisma.debt.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'debt-1',
    ...data,
  }))
  mockPrisma.debtScheduleItem.createMany.mockResolvedValue({ count: 36 })
})

describe('createDebtForUser — pre-existing loans', () => {
  it('stores a loan the user already had as pre-existing', async () => {
    const result = await createDebtForUser('user-1', { ...base, preExisting: true })

    expect(result.ok).toBe(true)
    expect(mockPrisma.debt.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ preExisting: true }),
    })
  })

  it('treats a debt as newly taken by default', async () => {
    await createDebtForUser('user-1', base)

    expect(mockPrisma.debt.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ preExisting: false }),
    })
  })
})
