import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockData, mockRates } = vi.hoisted(() => ({
  mockData: {
    mcpAddTransaction: vi.fn(),
    mcpContributeToGoal: vi.fn(),
    mcpApplyPrepayment: vi.fn(),
  },
  mockRates: vi.fn(),
}))

vi.mock('@/lib/services/mcp-data', () => mockData)
vi.mock('@/lib/services/currency', () => ({ getMainCurrencyRates: mockRates }))

import {
  CONFIRMABLE_TOOLS,
  DIRECT_EXPENSE_LIMIT_GEL,
  PENDING_ACTION_TTL_MS,
  addTransactionNeedsConfirmation,
  amountInGel,
  isConfirmableTool,
  runConfirmableTool,
} from './mcp-confirmable'
import { OutcomeError } from './outcome'

const GOAL = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  vi.clearAllMocks()
  mockRates.mockResolvedValue({ usd: { code: 'USD', rate: 2.7 }, eur: { code: 'EUR', rate: 3 } })
})

describe('spec constants', () => {
  it('expire proposals after 15 minutes and let expenses up to 100 GEL through', () => {
    expect(PENDING_ACTION_TTL_MS).toBe(15 * 60 * 1000)
    expect(DIRECT_EXPENSE_LIMIT_GEL).toBe(100)
  })
})

describe('add_transaction confirmation rule', () => {
  it('uses the GEL amount: ≤100 direct, above it needs confirmation', async () => {
    expect(await addTransactionNeedsConfirmation({ amount: 45 })).toBe(false)
    expect(await addTransactionNeedsConfirmation({ amount: 100 })).toBe(false)
    expect(await addTransactionNeedsConfirmation({ amount: 100.01 })).toBe(true)
    expect(mockRates).not.toHaveBeenCalled()
  })

  it('converts USD / EUR at the NBG rate', async () => {
    expect(await amountInGel(10, 'EUR')).toBe(30)
    expect(await addTransactionNeedsConfirmation({ amount: 37, currency: 'USD' })).toBe(false) // 99.9 GEL
    expect(await addTransactionNeedsConfirmation({ amount: 38, currency: 'USD' })).toBe(true) // 102.6 GEL
  })

  it('asks for confirmation when the size cannot be known', async () => {
    mockRates.mockResolvedValue({ usd: null, eur: null })
    expect(await addTransactionNeedsConfirmation({ amount: 1, currency: 'USD' })).toBe(true)

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRates.mockRejectedValue(new Error('NBG down'))
    expect(await addTransactionNeedsConfirmation({ amount: 1, currency: 'EUR' })).toBe(true)
    spy.mockRestore()
  })

  it('goal contributions and prepayments always need confirmation', async () => {
    expect(await CONFIRMABLE_TOOLS.contribute_to_goal.needsConfirmation({ goalId: GOAL, amount: 1 })).toBe(true)
    expect(
      await CONFIRMABLE_TOOLS.apply_prepayment.needsConfirmation({ debtId: GOAL, type: 'lump_sum', amount: 1 })
    ).toBe(true)
  })
})

describe('runConfirmableTool', () => {
  it('knows only the confirmable tools', async () => {
    expect(isConfirmableTool('apply_prepayment')).toBe(true)
    expect(isConfirmableTool('delete_transaction')).toBe(false)
    expect(isConfirmableTool('toString')).toBe(false)
    await expect(runConfirmableTool('delete_transaction', 'user-1', {})).rejects.toBeInstanceOf(OutcomeError)
  })

  it('re-validates the stored input before running it', async () => {
    await expect(runConfirmableTool('contribute_to_goal', 'user-1', { goalId: 'nope', amount: -5 })).rejects.toThrow(
      'The proposal is no longer valid'
    )
    expect(mockData.mcpContributeToGoal).not.toHaveBeenCalled()
  })

  it('runs the same service call as the tool, for the given user, with dates converted', async () => {
    mockData.mcpContributeToGoal.mockResolvedValue({ ok: true, data: { achieved: false } })
    const result = await runConfirmableTool('contribute_to_goal', 'user-1', {
      goalId: GOAL,
      amount: 50,
      date: '2026-12-01',
    })
    expect(result).toEqual({ achieved: false })
    expect(mockData.mcpContributeToGoal).toHaveBeenCalledWith('user-1', GOAL, {
      amount: 50,
      date: new Date('2026-12-01'),
    })

    mockData.mcpApplyPrepayment.mockResolvedValue({ ok: true, data: { monthsSaved: 3 } })
    await runConfirmableTool('apply_prepayment', 'user-1', { debtId: GOAL, type: 'lump_sum', amount: 2000 })
    expect(mockData.mcpApplyPrepayment).toHaveBeenCalledWith('user-1', GOAL, { type: 'lump_sum', amount: 2000 })

    mockData.mcpAddTransaction.mockResolvedValue({ ok: true, data: {} })
    await runConfirmableTool('add_transaction', 'user-1', { amount: 500, categoryName: 'Tech' })
    expect(mockData.mcpAddTransaction).toHaveBeenCalledWith('user-1', {
      amount: 500,
      categoryName: 'Tech',
      date: undefined,
    })
  })

  it('turns a service refusal into an OutcomeError', async () => {
    mockData.mcpApplyPrepayment.mockResolvedValue({ ok: false, error: 'Debt not found' })
    await expect(
      runConfirmableTool('apply_prepayment', 'user-1', { debtId: GOAL, type: 'lump_sum', amount: 1 })
    ).rejects.toThrow(new OutcomeError('Debt not found'))
  })
})
