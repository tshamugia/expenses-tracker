import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockSvc, mockGetLocale } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockGetLocale: vi.fn(),
  mockSvc: {
    createExpenseForUser: vi.fn(),
    updateExpenseForUser: vi.fn(),
    deleteExpenseForUser: vi.fn(),
    markExpensePaidForUser: vi.fn(),
    skipExpensePaymentForUser: vi.fn(),
    getExpensesForUser: vi.fn(),
  },
}))

vi.mock('@/auth', () => ({ auth: mockAuth }))
vi.mock('@/lib/services/expense-service', () => mockSvc)
vi.mock('next-intl/server', () => ({ getLocale: mockGetLocale }))

import en from '@/messages/en.json'
import ka from '@/messages/ka.json'

import {
  createExpense,
  deleteExpense,
  getExpenses,
  markExpensePaid,
  skipExpensePayment,
  updateExpense,
} from './expense-actions'

const ME = 'user-me'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetLocale.mockRejectedValue(new Error('No request scope'))
  mockAuth.mockResolvedValue({ user: { id: ME } })
  for (const fn of Object.values(mockSvc)) fn.mockResolvedValue({ success: true })
})

describe('expense Server Actions take the user from the session', () => {
  it('createExpense passes the session user to the service', async () => {
    await createExpense({ title: 'Rent', amount: 800 })
    expect(mockSvc.createExpenseForUser).toHaveBeenCalledWith(ME, { title: 'Rent', amount: 800 })
  })

  it('createExpense ignores a userId smuggled into the input', async () => {
    await createExpense({ title: 'Rent', amount: 800, userId: 'user-other' } as never)
    expect(mockSvc.createExpenseForUser.mock.calls[0][0]).toBe(ME)
  })

  it('updateExpense, deleteExpense and markExpensePaid use the session user', async () => {
    await updateExpense('exp-1', { title: 'Rent' })
    await deleteExpense('exp-1')
    await markExpensePaid('exp-1')
    expect(mockSvc.updateExpenseForUser).toHaveBeenCalledWith(ME, 'exp-1', { title: 'Rent' })
    expect(mockSvc.deleteExpenseForUser).toHaveBeenCalledWith(ME, 'exp-1')
    expect(mockSvc.markExpensePaidForUser).toHaveBeenCalledWith(ME, 'exp-1')
  })

  it('skipExpensePayment uses the session user', async () => {
    await skipExpensePayment('exp-1')
    expect(mockSvc.skipExpensePaymentForUser).toHaveBeenCalledWith(ME, 'exp-1')
  })

  it('getExpenses reads the session user', async () => {
    await getExpenses()
    expect(mockSvc.getExpensesForUser).toHaveBeenCalledWith(ME)
  })
})

describe('expense Server Actions reject requests without a session', () => {
  beforeEach(() => mockAuth.mockResolvedValue(null))

  it.each([
    ['createExpense', () => createExpense({ title: 'x', amount: 1 })],
    ['updateExpense', () => updateExpense('exp-1', { title: 'x' })],
    ['deleteExpense', () => deleteExpense('exp-1')],
    ['markExpensePaid', () => markExpensePaid('exp-1')],
    ['skipExpensePayment', () => skipExpensePayment('exp-1')],
    ['getExpenses', () => getExpenses()],
  ])('%s returns Unauthorized and never reaches the service', async (_name, call) => {
    const result = await call()
    expect(result).toEqual({ success: false, error: 'Unauthorized' })
    for (const fn of Object.values(mockSvc)) expect(fn).not.toHaveBeenCalled()
  })
})

describe('expense Server Actions return messages in the request locale', () => {
  const notFound = {
    success: false,
    error: 'Expense not found or access denied',
    code: 'expenseNotFound',
  }

  it('translates a coded service error into Georgian and drops the code', async () => {
    mockGetLocale.mockResolvedValue('ka')
    mockSvc.deleteExpenseForUser.mockResolvedValue(notFound)
    expect(await deleteExpense('exp-1')).toEqual({
      success: false,
      error: ka.ActionMessages.expenseNotFound,
    })
  })

  it('keeps the same English text for English users', async () => {
    mockGetLocale.mockResolvedValue('en')
    mockSvc.deleteExpenseForUser.mockResolvedValue(notFound)
    expect(await deleteExpense('exp-1')).toEqual({
      success: false,
      error: 'Expense not found or access denied',
    })
    expect(en.ActionMessages.expenseNotFound).toBe('Expense not found or access denied')
  })

  it('shows the translated fallback, not the raw exception, when the service failed unexpectedly', async () => {
    mockGetLocale.mockResolvedValue('ka')
    mockSvc.createExpenseForUser.mockResolvedValue({
      success: false,
      error: 'connect ECONNREFUSED',
      code: 'expenseCreateFailed',
    })
    expect(await createExpense({ title: 'Rent', amount: 800 })).toEqual({
      success: false,
      error: ka.ActionMessages.expenseCreateFailed,
    })
  })

  it('translates Unauthorized', async () => {
    mockGetLocale.mockResolvedValue('ka')
    mockAuth.mockResolvedValue(null)
    expect(await getExpenses()).toEqual({ success: false, error: ka.ActionMessages.unauthorized })
  })
})
