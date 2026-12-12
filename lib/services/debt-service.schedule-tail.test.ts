import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSchedule, roundMoney, type ScheduleRow } from '@/lib/services/amortization'

const { mockPrisma, mockPaidOff, mockRegeneratePlan } = vi.hoisted(() => ({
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
vi.mock('@/lib/services/spend-status-service', () => ({ getCurrencyContext: vi.fn() }))
vi.mock('@/lib/services/notification-service', () => ({ notifyDebtPaidOff: mockPaidOff }))
vi.mock('@/lib/services/plan-generation', () => ({ regenerateCurrentPlan: mockRegeneratePlan }))

import { applyPrepaymentForUser, recordDebtPaymentForUser } from './debt-service'

const USER_ID = 'user-1'
const D = (y: number, m: number, d: number) => new Date(y, m - 1, d)

function scheduleFixture(firstPaymentDate: Date, paidCount = 0) {
  return buildSchedule({ principal: 5000, annualRatePct: 18, termMonths: 24, firstPaymentDate }).map(
    (row: ScheduleRow, i) => ({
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
    })
  )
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
    firstPaymentDate: D(2026, 1, 15),
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockPaidOff.mockResolvedValue({ success: true })
  mockRegeneratePlan.mockResolvedValue(true)
  mockPrisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(mockPrisma))
  mockPrisma.transaction.create.mockResolvedValue({ id: 'tx-1' })
  mockPrisma.debtScheduleItem.update.mockResolvedValue({})
  mockPrisma.debtScheduleItem.updateMany.mockResolvedValue({ count: 1 })
  mockPrisma.debtScheduleItem.deleteMany.mockResolvedValue({ count: 0 })
  mockPrisma.debtScheduleItem.createMany.mockResolvedValue({ count: 0 })
  mockPrisma.debt.update.mockResolvedValue(makeDebt())
})

describe('recordDebtPaymentForUser — amount differs from the installment', () => {
  const first = scheduleFixture(D(2026, 1, 15))[0]

  beforeEach(() => {
    mockPrisma.debtScheduleItem.findFirst.mockResolvedValue({ ...first, debt: makeDebt() })
  })

  it('an underpayment reduces principal only by what the money covered and re-amortizes the rest', async () => {
    // count #1: paid rows after this one (none); count #2: unpaid rows left
    mockPrisma.debtScheduleItem.count.mockResolvedValueOnce(0).mockResolvedValueOnce(24)

    const result = await recordDebtPaymentForUser(USER_ID, 'item-1', { amount: 150 })

    expect(result.ok).toBe(true)
    expect(mockPrisma.debtScheduleItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'item-1', paid: false },
      data: expect.objectContaining({ paid: true, paidAmount: 150 }),
    })
    const update = mockPrisma.debtScheduleItem.update.mock.calls[0][0]
    expect(update.data).toMatchObject({
      payment: 150,
      principalPart: 75, // 150 − 75.00 interest
      remainingPrincipal: 4925,
    })
    expect(mockPrisma.debtScheduleItem.deleteMany).toHaveBeenCalledWith({
      where: { debtId: 'debt-1', paid: false, seq: { gt: 1 } },
    })
    const tail = mockPrisma.debtScheduleItem.createMany.mock.calls[0][0].data
    expect(tail[0].seq).toBe(2)
    expect(roundMoney(tail.reduce((s: number, r: { principalPart: number }) => s + r.principalPart, 0))).toBe(4925)
    expect(tail.length).toBeGreaterThan(23) // the shortfall lengthens the loan
    expect(mockPrisma.debt.update).toHaveBeenCalledWith({
      where: { id: 'debt-1' },
      data: { termMonths: 1 + tail.length },
    })
  })

  it('the scheduled amount leaves the schedule as it is', async () => {
    mockPrisma.debtScheduleItem.count.mockResolvedValue(23)

    const result = await recordDebtPaymentForUser(USER_ID, 'item-1')

    expect(result.ok).toBe(true)
    const update = mockPrisma.debtScheduleItem.update.mock.calls[0][0]
    expect(update.data).not.toHaveProperty('principalPart')
    expect(mockPrisma.debtScheduleItem.deleteMany).not.toHaveBeenCalled()
    expect(mockPrisma.debtScheduleItem.createMany).not.toHaveBeenCalled()
  })

  it('an amount that clears the whole balance closes the debt', async () => {
    mockPrisma.debtScheduleItem.count.mockResolvedValueOnce(0).mockResolvedValueOnce(0)

    const result = await recordDebtPaymentForUser(USER_ID, 'item-1', { amount: 5075 })

    expect(result.ok && result.data.paidOff).toBe(true)
    expect(mockPrisma.debtScheduleItem.update.mock.calls[0][0].data).toMatchObject({
      principalPart: 5000,
      remainingPrincipal: 0,
    })
    expect(mockPrisma.debtScheduleItem.createMany).not.toHaveBeenCalled()
    expect(mockPrisma.debt.update).toHaveBeenCalledWith({
      where: { id: 'debt-1' },
      data: { status: 'PAID_OFF' },
    })
    expect(mockPaidOff).toHaveBeenCalled()
  })

  it('refuses a different amount when a later installment is already paid', async () => {
    mockPrisma.debtScheduleItem.count.mockResolvedValueOnce(1)

    const result = await recordDebtPaymentForUser(USER_ID, 'item-1', { amount: 150 })

    expect(result.ok).toBe(false)
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
  })
})

describe('applyPrepaymentForUser — due dates', () => {
  it('keeps the regenerated tail on the first payment day (no drift to the 28th)', async () => {
    const firstPaymentDate = D(2026, 1, 31)
    mockPrisma.debt.findFirst.mockResolvedValue(
      makeDebt({ firstPaymentDate, schedule: scheduleFixture(firstPaymentDate, 1) })
    )

    const result = await applyPrepaymentForUser(USER_ID, 'debt-1', { type: 'lump_sum', amount: 1000 })

    expect(result.ok).toBe(true)
    const tail = mockPrisma.debtScheduleItem.createMany.mock.calls[0][0].data
    expect(tail[0]).toMatchObject({ seq: 2, dueDate: D(2026, 2, 28) })
    expect(tail[1]).toMatchObject({ seq: 3, dueDate: D(2026, 3, 31) })
    expect(tail[3]).toMatchObject({ seq: 5, dueDate: D(2026, 5, 31) })
  })
})
