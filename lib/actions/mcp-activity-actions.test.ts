import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockList } = vi.hoisted(() => ({ mockAuth: vi.fn(), mockList: vi.fn() }))

vi.mock('@/auth', () => ({ auth: mockAuth }))
vi.mock('@/lib/services/mcp-audit', () => ({ listActivityForUser: mockList }))

import { listClaudeActivity } from './mcp-activity-actions'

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
