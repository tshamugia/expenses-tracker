import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSchedule, type ScheduleRow } from '@/lib/services/amortization'

const { mockPrisma, mockContext, mockPaidOff, mockRegeneratePlan } = vi.hoisted(() => ({
  mockContext: vi.fn(),
  mockPaidOff: vi.fn(),
  mockRegeneratePlan: vi.fn(),
  mockPrisma: {
    debt: { findFirst: vi.fn(), update: vi.fn() },
    debtScheduleItem: {
      createMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
      deleteMany: vi.fn(),
    },
    transaction: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({
  getCurrencyContext: mockContext,
}))
vi.mock('@/lib/services/notification-service', () => ({
  notifyDebtPaidOff: mockPaidOff,
}))
vi.mock('@/lib/services/plan-generation', () => ({
  regenerateCurrentPlan: mockRegeneratePlan,
}))

import { applyPrepaymentForUser, recordDebtPaymentForUser } from './debt-service'

const USER_ID = 'user-1'
const FIRST_DATE = new Date(2026, 0, 15)

// Stored schedule built from the real engine, first `paidCount` rows paid.
function scheduleFixture(principal: number, rate: number, term: number, paidCount = 0) {
  return buildSchedule({
    principal,
    annualRatePct: rate,
    termMonths: term,
    firstPaymentDate: FIRST_DATE,
  }).map((row: ScheduleRow, i) => ({
    id: `item-${row.seq}`,
    debtId: 'debt-1',
    seq: row.seq,
    dueDate: row.dueDate,
    payment: row.payment,
    interestPart: row.interestPart,
    principalPart: row.principalPart,
    remainingPrincipal: row.remainingPrincipal,
    paid: i < paidCount,
    paidAt: i < paidCount ? new Date() : null,
    paidAmount: i < paidCount ? row.payment : null,
    transactionId: null,
  }))
}

function makeDebt(overrides = {}) {
  return {
    id: 'debt-1',
    userId: USER_ID,
    name: 'Consumer loan',
    principal: 5000,
    annualRatePct: 18,
    termMonths: 24,
    monthlyPayment: 249.62,
    currency: 'GEL',
    firstPaymentDate: FIRST_DATE,
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockContext.mockResolvedValue({ defaultCurrency: 'GEL', usdRate: null, eurRate: null })
  mockPaidOff.mockResolvedValue({ success: true })
  mockRegeneratePlan.mockResolvedValue(true)
  // Run the $transaction callback against the same mock (tx === prisma)
  mockPrisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) =>
    cb(mockPrisma)
  )
  mockPrisma.transaction.create.mockResolvedValue({ id: 'tx-1' })
})

describe('recordDebtPaymentForUser — entrySource', () => {
  beforeEach(() => {
    mockPrisma.debtScheduleItem.findFirst.mockResolvedValue({
      ...scheduleFixture(5000, 18, 24)[0],
      id: 'item-1',
      debt: makeDebt(),
    })
    mockPrisma.debtScheduleItem.update.mockResolvedValue({})
    mockPrisma.debtScheduleItem.updateMany.mockResolvedValue({ count: 1 })
    mockPrisma.debtScheduleItem.count.mockResolvedValue(23) // still unpaid rows
  })

  it('defaults the ledger EXPENSE to MANUAL', async () => {
    const result = await recordDebtPaymentForUser(USER_ID, 'item-1')

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'EXPENSE', amount: 249.62, entrySource: 'MANUAL' }),
    })
  })

  it('records the given source (CLAUDE from the MCP server)', async () => {
    // a different amount first checks for later paid rows (none)
    mockPrisma.debtScheduleItem.count.mockResolvedValueOnce(0)
    const result = await recordDebtPaymentForUser(USER_ID, 'item-1', { amount: 300 }, undefined, 'CLAUDE')

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'EXPENSE', amount: 300, entrySource: 'CLAUDE' }),
    })
  })

  it('claims the installment with a conditional update inside the transaction', async () => {
    const result = await recordDebtPaymentForUser(USER_ID, 'item-1')

    expect(result.ok).toBe(true)
    expect(mockPrisma.debtScheduleItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'item-1', paid: false },
      data: expect.objectContaining({ paid: true, paidAmount: 249.62 }),
    })
    expect(mockPrisma.debtScheduleItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { transactionId: 'tx-1' },
    })
  })

  it('writes no ledger entry when a concurrent request already paid it (double-click)', async () => {
    // Both requests read the row as unpaid; the second loses the conditional update
    mockPrisma.debtScheduleItem.updateMany.mockResolvedValue({ count: 0 })

    const result = await recordDebtPaymentForUser(USER_ID, 'item-1')

    expect(result).toEqual({ ok: false, error: 'Installment is already paid', code: 'installmentAlreadyPaid' })
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
    expect(mockPrisma.debtScheduleItem.update).not.toHaveBeenCalled()
  })
})

describe('applyPrepaymentForUser — entrySource', () => {
  beforeEach(() => {
    mockPrisma.debt.findFirst.mockResolvedValue(makeDebt({ schedule: scheduleFixture(5000, 18, 24, 3) }))
    mockPrisma.debtScheduleItem.deleteMany.mockResolvedValue({ count: 21 })
    mockPrisma.debtScheduleItem.createMany.mockResolvedValue({ count: 10 })
    mockPrisma.debt.update.mockResolvedValue(makeDebt())
  })

  it('defaults the lump-sum ledger EXPENSE to MANUAL', async () => {
    const result = await applyPrepaymentForUser(USER_ID, 'debt-1', { type: 'lump_sum', amount: 2000 })

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'EXPENSE', amount: 2000, entrySource: 'MANUAL' }),
    })
  })

  it('records the given source (CLAUDE from the MCP server)', async () => {
    const result = await applyPrepaymentForUser(
      USER_ID,
      'debt-1',
      { type: 'lump_sum', amount: 2000 },
      undefined,
      'CLAUDE'
    )

    expect(result.ok).toBe(true)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'EXPENSE', amount: 2000, entrySource: 'CLAUDE' }),
    })
  })
})
