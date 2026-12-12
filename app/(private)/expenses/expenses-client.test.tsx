import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SerializedExpenseWithRelations } from '@/types/expense-types'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/actions/expense-actions', () => ({
  createExpense: vi.fn(),
  updateExpense: vi.fn(),
  deleteExpense: vi.fn(),
  markExpensePaid: vi.fn(),
}))
vi.mock('@/components/expenses/expenses-page', () => ({ ExpensesPage: () => null }))

import { transformExpense } from './expenses-client'

function expense(
  nextDueDate: Date | null,
  paid = false
): SerializedExpenseWithRelations {
  return {
    id: 'exp-1',
    title: 'Rent',
    amount: 900,
    currency: 'GEL',
    nextDueDate,
    payments: paid ? [{ paid: true }] : [],
    paymentCard: null,
  } as unknown as SerializedExpenseWithRelations
}

// Issue #42 — a user in Tbilisi (UTC+4); due dates are stored as midnight UTC
describe('transformExpense — overdue is day-granular', () => {
  const originalTZ = process.env.TZ
  beforeEach(() => {
    process.env.TZ = 'Asia/Tbilisi'
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    if (originalTZ === undefined) delete process.env.TZ
    else process.env.TZ = originalTZ
  })

  it('does not flag a payment due today as overdue (later in the day)', () => {
    vi.setSystemTime(new Date('2026-12-12T15:00:00Z')) // 19:00 in Tbilisi
    expect(transformExpense(expense(new Date('2026-12-12'))).isOverdue).toBe(false)
  })

  it('does not flag it just after midnight either', () => {
    vi.setSystemTime(new Date('2026-12-11T20:30:00Z')) // 00:30 on the 12th in Tbilisi
    expect(transformExpense(expense(new Date('2026-12-12'))).isOverdue).toBe(false)
  })

  it('flags a payment due yesterday, unless it is paid', () => {
    vi.setSystemTime(new Date('2026-12-12T08:00:00Z'))
    expect(transformExpense(expense(new Date('2026-12-11'))).isOverdue).toBe(true)
    expect(transformExpense(expense(new Date('2026-12-11'), true)).isOverdue).toBe(false)
  })

  it('never flags an expense without a due date', () => {
    expect(transformExpense(expense(null)).isOverdue).toBe(false)
  })
})
