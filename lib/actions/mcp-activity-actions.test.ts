import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockList, mockPending } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockList: vi.fn(),
  mockPending: {
    listPendingActionsForUser: vi.fn(),
    confirmPendingActionForUser: vi.fn(),
    rejectPendingActionForUser: vi.fn(),
  },
}))

vi.mock('@/auth', () => ({ auth: mockAuth }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/services/mcp-audit', () => ({ listActivityForUser: mockList }))
vi.mock('@/lib/services/mcp-pending', () => mockPending)

import {
  confirmPendingClaudeAction,
  listClaudeActivity,
  listPendingClaudeActions,
  rejectPendingClaudeAction,
} from './mcp-activity-actions'

const PA_ID = '11111111-1111-4111-8111-111111111111'

const PAGE = { items: [], page: 1, pageSize: 20, total: 0, hasMore: false }

beforeEach(() => {
  vi.clearAllMocks()
  mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
  mockList.mockResolvedValue(PAGE)
})

describe('listClaudeActivity', () => {
  it('rejects anonymous callers without reading anything', async () => {
    mockAuth.mockResolvedValue(null)
    expect(await listClaudeActivity()).toEqual({ success: false, error: 'Unauthorized' })
    expect(mockList).not.toHaveBeenCalled()
  })

  it('reads the session user’s log for the requested page', async () => {
    expect(await listClaudeActivity(3)).toEqual({ success: true, data: PAGE })
    expect(mockList).toHaveBeenCalledWith('user-1', { page: 3 })
  })

  it('falls back to page 1 for invalid page numbers', async () => {
    for (const bad of [0, -1, 1.5, Number.NaN, 1e9]) await listClaudeActivity(bad)
    for (const call of mockList.mock.calls) expect(call[1]).toEqual({ page: 1 })
  })

  it('hides internal errors', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockList.mockRejectedValue(new Error('connection string leaked'))
    expect(await listClaudeActivity()).toEqual({ success: false, error: 'Failed to load activity' })
    spy.mockRestore()
  })
})

describe('pending Claude actions', () => {
  it('reject anonymous callers', async () => {
    mockAuth.mockResolvedValue(null)
    expect((await listPendingClaudeActions()).success).toBe(false)
    expect((await confirmPendingClaudeAction(PA_ID)).success).toBe(false)
    expect((await rejectPendingClaudeAction(PA_ID)).success).toBe(false)
    for (const fn of Object.values(mockPending)) expect(fn).not.toHaveBeenCalled()
  })

  it('list the session user’s proposals', async () => {
    mockPending.listPendingActionsForUser.mockResolvedValue([{ id: PA_ID }])
    expect(await listPendingClaudeActions()).toEqual({ success: true, data: [{ id: PA_ID }] })
    expect(mockPending.listPendingActionsForUser).toHaveBeenCalledWith('user-1')
  })

  it('confirm and reject for the session user only, and refuse malformed ids', async () => {
    mockPending.confirmPendingActionForUser.mockResolvedValue({ ok: true, data: { action: 'apply_prepayment', result: {} } })
    expect(await confirmPendingClaudeAction(PA_ID)).toEqual({ success: true, data: { action: 'apply_prepayment' } })
    expect(mockPending.confirmPendingActionForUser).toHaveBeenCalledWith('user-1', PA_ID)

    mockPending.rejectPendingActionForUser.mockResolvedValue({ ok: false, error: 'This proposal has expired' })
    expect(await rejectPendingClaudeAction(PA_ID)).toEqual({ success: false, error: 'This proposal has expired' })
    expect(mockPending.rejectPendingActionForUser).toHaveBeenCalledWith('user-1', PA_ID)

    expect(await confirmPendingClaudeAction('not-a-uuid')).toEqual({ success: false, error: 'Proposal not found' })
    expect(mockPending.confirmPendingActionForUser).toHaveBeenCalledTimes(1)
  })
})
