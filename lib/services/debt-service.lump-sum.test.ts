import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSchedule, type ScheduleRow } from '@/lib/services/amortization'

const { mockPrisma, mockPaidOff, mockRegeneratePlan } = vi.hoisted(() => ({
  mockPaidOff: vi.fn(),
  mockRegeneratePlan: vi.fn(),
  mockPrisma: {
    debt: { findFirst: vi.fn(), update: vi.fn() },
    debtScheduleItem: {
      create: vi.fn(),
      createMany: vi.fn(),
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

import { computeDebtProgress } from './debt-overview'
import { applyPrepaymentForUser } from './debt-service'

const USER_ID = 'user-1'
const FIRST_DATE = new Date(2026, 0, 15)
const NOW = new Date(2026, 3, 2)

function scheduleFixture(paidCount: number) {
  return buildSchedule({ principal: 5000, annualRatePct: 18, termMonths: 24, firstPaymentDate: FIRST_DATE }).map(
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

const schedule = scheduleFixture(3)
// Principal still owed before installment #4
const OWED = Number((schedule[2].remainingPrincipal).toFixed(2))

function makeDebt() {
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
    schedule,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockPaidOff.mockResolvedValue({ success: true })
  mockRegeneratePlan.mockResolvedValue(true)
  mockPrisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(mockPrisma))
  mockPrisma.transaction.create.mockResolvedValue({ id: 'tx-lump' })
  mockPrisma.debt.findFirst.mockResolvedValue(makeDebt())
  mockPrisma.debt.update.mockResolvedValue({})
  mockPrisma.debtScheduleItem.deleteMany.mockResolvedValue({ count: 21 })
  mockPrisma.debtScheduleItem.createMany.mockResolvedValue({ count: 10 })
  mockPrisma.debtScheduleItem.create.mockResolvedValue({})
})

describe('applyPrepaymentForUser — full early payoff', () => {
  it('settles the current installment with the lump sum and closes the debt', async () => {
    const amount = OWED + 60 // what the bank asked: principal + this month's interest
    const result = await applyPrepaymentForUser(USER_ID, 'debt-1', { type: 'lump_sum', amount }, NOW)

    expect(result.ok && result.data.paidOff).toBe(true)
    expect(mockPrisma.debtScheduleItem.createMany).not.toHaveBeenCalled()
    expect(mockPrisma.debtScheduleItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        debtId: 'debt-1',
        seq: 4,
        paid: true,
        paidAt: NOW,
        paidAmount: amount,
        principalPart: OWED,
        interestPart: 60,
        remainingPrincipal: 0,
        transactionId: 'tx-lump',
      }),
    })
    expect(mockPrisma.debt.update).toHaveBeenCalledWith({
      where: { id: 'debt-1' },
      data: { status: 'PAID_OFF', termMonths: 4 },
    })
    expect(mockPaidOff).toHaveBeenCalledWith(USER_ID, 'Consumer loan')
  })

  it('links the payoff through the schedule row, not as a separate prepayment', async () => {
    await applyPrepaymentForUser(USER_ID, 'debt-1', { type: 'lump_sum', amount: OWED }, NOW)

    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ amount: OWED, prepaidDebtId: null }),
    })
  })

  it('leaves nothing unpaid: the settled row is the last one', async () => {
    await applyPrepaymentForUser(USER_ID, 'debt-1', { type: 'lump_sum', amount: OWED }, NOW)
    const settled = mockPrisma.debtScheduleItem.create.mock.calls[0][0].data
    const after = [...schedule.slice(0, 3), { ...settled, paidAmount: OWED }]
    const progress = computeDebtProgress(after, NOW, 5000)
    expect(progress.remainingPrincipal).toBe(0)
    expect(progress.nextDueDate).toBeNull()
  })
})

describe('applyPrepaymentForUser — partial early repayment', () => {
  it('links the ledger entry to the debt and keeps the debt active', async () => {
    const result = await applyPrepaymentForUser(USER_ID, 'debt-1', { type: 'lump_sum', amount: 1000 }, NOW)

    expect(result.ok && result.data.paidOff).toBe(false)
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'EXPENSE', amount: 1000, prepaidDebtId: 'debt-1' }),
    })
    expect(mockPrisma.debtScheduleItem.createMany).toHaveBeenCalled()
    expect(mockPrisma.debtScheduleItem.create).not.toHaveBeenCalled()
    expect(mockPrisma.debt.update).toHaveBeenCalledWith({
      where: { id: 'debt-1' },
      data: expect.not.objectContaining({ status: 'PAID_OFF' }),
    })
    expect(mockPaidOff).not.toHaveBeenCalled()
  })

  it('books no ledger entry for an extra monthly amount', async () => {
    await applyPrepaymentForUser(USER_ID, 'debt-1', { type: 'extra_monthly', amount: 50 }, NOW)
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
  })
})

describe('computeDebtProgress — after a partial early repayment', () => {
  it('keeps the original loan amount and counts the prepayment as paid', () => {
    // 3 installments paid, then 1000 prepaid: the unpaid tail owes 1000 less
    const paid = schedule.slice(0, 3)
    const tail = [
      { ...schedule[3], principalPart: schedule[3].principalPart - 1000 },
      ...schedule.slice(4),
    ]
    const progress = computeDebtProgress([...paid, ...tail], NOW, 5000)
    const paidInstallments = paid.reduce((s, r) => s + r.principalPart, 0)

    expect(progress.originalPrincipal).toBe(5000)
    expect(progress.paidPrincipal).toBeCloseTo(paidInstallments + 1000, 2)
    expect(progress.remainingPrincipal).toBeCloseTo(5000 - paidInstallments - 1000, 2)
  })

  it('without the starting principal falls back to the schedule', () => {
    const progress = computeDebtProgress(schedule, NOW)
    expect(progress.originalPrincipal).toBe(5000)
  })
})
