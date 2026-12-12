import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockAudit, mockRun } = vi.hoisted(() => ({
  mockPrisma: {
    pendingAction: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    notification: { create: vi.fn() },
    goal: { findMany: vi.fn() },
    debt: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
  },
  mockAudit: vi.fn(),
  mockRun: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/mcp-audit', () => ({ recordMcpAudit: mockAudit }))
vi.mock('@/lib/services/mcp-confirmable', () => ({
  PENDING_ACTION_TTL_MS: 15 * 60 * 1000,
  runConfirmableTool: mockRun,
}))

import { OutcomeError } from './outcome'
import {
  confirmPendingActionForUser,
  createPendingAction,
  expireStalePendingActions,
  listPendingActionsForUser,
  rejectPendingActionForUser,
} from './mcp-pending'

const NOW = new Date('2026-12-12T10:00:00Z')
const LATER = new Date('2026-12-12T10:10:00Z')
const USER = 'user-1'
const ID = 'pa-1'
const GOAL = '11111111-1111-4111-8111-111111111111'

const openRow = (over: Record<string, unknown> = {}) => ({
  id: ID,
  action: 'contribute_to_goal',
  payload: { goalId: GOAL, amount: 50 },
  status: 'PENDING',
  expiresAt: new Date('2026-12-12T10:15:00Z'),
  tokenId: 'tok-1',
  clientName: 'Claude',
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.pendingAction.updateMany.mockResolvedValue({ count: 1 })
  mockPrisma.goal.findMany.mockResolvedValue([])
  mockPrisma.debt.findMany.mockResolvedValue([])
  mockPrisma.category.findMany.mockResolvedValue([])
})

describe('createPendingAction', () => {
  it('stores the proposal with a 15-minute expiry and notifies the user', async () => {
    mockPrisma.pendingAction.create.mockResolvedValue({ id: ID, expiresAt: new Date('2026-12-12T10:15:00Z') })
    const res = await createPendingAction({
      userId: USER,
      action: 'apply_prepayment',
      payload: { debtId: GOAL, type: 'lump_sum', amount: 2000 },
      tokenId: 'tok-1',
      clientName: 'Claude',
      now: NOW,
    })
    expect(res).toEqual({ id: ID, expiresAt: new Date('2026-12-12T10:15:00Z') })
    expect(mockPrisma.pendingAction.create).toHaveBeenCalledWith({
      data: {
        userId: USER,
        action: 'apply_prepayment',
        payload: { debtId: GOAL, type: 'lump_sum', amount: 2000 },
        tokenId: 'tok-1',
        clientName: 'Claude',
        expiresAt: new Date('2026-12-12T10:15:00Z'),
      },
      select: { id: true, expiresAt: true },
    })
    const note = mockPrisma.notification.create.mock.calls[0][0].data
    expect(note.userId).toBe(USER)
    expect(note.actionUrl).toBe('/settings#claude-activity')
    expect(JSON.parse(note.metadata)).toEqual({ kind: 'mcp-pending-action', pendingActionId: ID })
  })

  it('still succeeds when the notification cannot be written', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPrisma.pendingAction.create.mockResolvedValue({ id: ID, expiresAt: NOW })
    mockPrisma.notification.create.mockRejectedValue(new Error('db'))
    await expect(createPendingAction({ userId: USER, action: 'a', payload: {}, now: NOW })).resolves.toEqual({
      id: ID,
      expiresAt: NOW,
    })
    spy.mockRestore()
  })
})

describe('listing and expiry', () => {
  it('expires overdue proposals of this user only', async () => {
    mockPrisma.pendingAction.updateMany.mockResolvedValue({ count: 2 })
    expect(await expireStalePendingActions(USER, NOW)).toBe(2)
    expect(mockPrisma.pendingAction.updateMany).toHaveBeenCalledWith({
      where: { userId: USER, status: 'PENDING', expiresAt: { lte: NOW } },
      data: { status: 'EXPIRED', decidedAt: NOW },
    })
  })

  it('lists open proposals with the targeted goal / debt / category resolved for this user', async () => {
    mockPrisma.pendingAction.findMany.mockResolvedValue([
      { ...openRow(), createdAt: NOW },
      { ...openRow({ id: 'pa-2', action: 'apply_prepayment', payload: { debtId: 'd1', type: 'lump_sum', amount: 9 } }), createdAt: NOW },
      { ...openRow({ id: 'pa-3', action: 'add_transaction', payload: { amount: 500, categoryId: 'c1' } }), createdAt: NOW },
      { ...openRow({ id: 'pa-4', action: 'add_transaction', payload: { amount: 500, currency: 'USD', categoryName: 'Tech' } }), createdAt: NOW },
    ])
    mockPrisma.goal.findMany.mockResolvedValue([{ id: GOAL, name: 'Laptop', currency: 'GEL' }])
    mockPrisma.debt.findMany.mockResolvedValue([{ id: 'd1', name: 'Car loan', currency: 'USD' }])
    mockPrisma.category.findMany.mockResolvedValue([{ id: 'c1', categoryName: 'Food' }])

    const items = await listPendingActionsForUser(USER, NOW)

    expect(mockPrisma.pendingAction.findMany.mock.calls[0][0].where).toEqual({
      userId: USER,
      status: 'PENDING',
      expiresAt: { gt: NOW },
    })
    expect(mockPrisma.goal.findMany.mock.calls[0][0].where).toEqual({ userId: USER, id: { in: [GOAL] } })
    expect(mockPrisma.debt.findMany.mock.calls[0][0].where).toEqual({ userId: USER, id: { in: ['d1'] } })
    expect(items.map((i) => [i.id, i.subject, i.currency])).toEqual([
      ['pa-1', 'Laptop', 'GEL'],
      ['pa-2', 'Car loan', 'USD'],
      ['pa-3', 'Food', 'GEL'],
      ['pa-4', 'Tech', 'USD'],
    ])
    expect(mockPrisma.pendingAction.findMany.mock.calls[0][0].select).not.toHaveProperty('tokenId')
  })

  it('skips the lookups when nothing is open', async () => {
    mockPrisma.pendingAction.findMany.mockResolvedValue([])
    expect(await listPendingActionsForUser(USER, NOW)).toEqual([])
    expect(mockPrisma.goal.findMany).not.toHaveBeenCalled()
  })
})

describe('confirmPendingActionForUser', () => {
  it('claims the proposal atomically, runs it once and logs the decision', async () => {
    mockPrisma.pendingAction.findFirst.mockResolvedValue(openRow())
    mockRun.mockResolvedValue({ achieved: false })

    const res = await confirmPendingActionForUser(USER, ID, LATER)

    expect(res).toEqual({ ok: true, data: { action: 'contribute_to_goal', result: { achieved: false } } })
    expect(mockPrisma.pendingAction.findFirst.mock.calls[0][0].where).toEqual({ id: ID, userId: USER })
    expect(mockPrisma.pendingAction.updateMany).toHaveBeenCalledWith({
      where: { id: ID, userId: USER, status: 'PENDING', expiresAt: { gt: LATER } },
      data: { status: 'CONFIRMED', decidedAt: LATER },
    })
    expect(mockRun).toHaveBeenCalledTimes(1)
    expect(mockRun).toHaveBeenCalledWith('contribute_to_goal', USER, { goalId: GOAL, amount: 50 })
    expect(mockAudit).toHaveBeenCalledWith({
      userId: USER,
      actor: 'USER',
      action: 'contribute_to_goal',
      tokenId: 'tok-1',
      clientName: 'Claude',
      input: { goalId: GOAL, amount: 50 },
      result: 'SUCCESS',
    })
  })

  it('does not run when another request already claimed it', async () => {
    mockPrisma.pendingAction.findFirst.mockResolvedValue(openRow())
    mockPrisma.pendingAction.updateMany.mockResolvedValue({ count: 0 })
    expect(await confirmPendingActionForUser(USER, ID, LATER)).toEqual({
      ok: false,
      error: 'This proposal was already decided',
    })
    expect(mockRun).not.toHaveBeenCalled()
  })

  it('refuses unknown, foreign, decided and expired proposals', async () => {
    mockPrisma.pendingAction.findFirst.mockResolvedValue(null)
    expect(await confirmPendingActionForUser(USER, ID, LATER)).toEqual({ ok: false, error: 'Proposal not found' })

    mockPrisma.pendingAction.findFirst.mockResolvedValue(openRow({ status: 'REJECTED' }))
    expect(await confirmPendingActionForUser(USER, ID, LATER)).toEqual({
      ok: false,
      error: 'This proposal was already rejected',
    })

    mockPrisma.pendingAction.findFirst.mockResolvedValue(openRow())
    const afterExpiry = new Date('2026-12-12T10:15:00Z')
    expect(await confirmPendingActionForUser(USER, ID, afterExpiry)).toEqual({
      ok: false,
      error: 'This proposal has expired',
    })
    expect(mockPrisma.pendingAction.updateMany).toHaveBeenLastCalledWith({
      where: { id: ID, status: 'PENDING' },
      data: { status: 'EXPIRED', decidedAt: afterExpiry },
    })
    expect(mockRun).not.toHaveBeenCalled()
  })

  it('marks the proposal FAILED with the reason when the action is refused', async () => {
    mockPrisma.pendingAction.findFirst.mockResolvedValue(openRow())
    mockRun.mockRejectedValue(new OutcomeError('Goal is archived'))
    expect(await confirmPendingActionForUser(USER, ID, LATER)).toEqual({ ok: false, error: 'Goal is archived' })
    expect(mockPrisma.pendingAction.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { status: 'FAILED', message: 'Goal is archived' },
    })
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ result: 'REJECTED', message: 'Goal is archived' }))
  })

  it('hides unexpected error details', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPrisma.pendingAction.findFirst.mockResolvedValue(openRow())
    mockRun.mockRejectedValue(new Error('connection reset'))
    const res = await confirmPendingActionForUser(USER, ID, LATER)
    expect(res).toEqual({ ok: false, error: 'The action could not be completed' })
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ result: 'ERROR' }))
    spy.mockRestore()
  })
})

describe('rejectPendingActionForUser', () => {
  it('closes the proposal without running it and logs the decision', async () => {
    mockPrisma.pendingAction.findFirst.mockResolvedValue(openRow())
    expect(await rejectPendingActionForUser(USER, ID, LATER)).toEqual({ ok: true, data: { id: ID } })
    expect(mockPrisma.pendingAction.updateMany).toHaveBeenCalledWith({
      where: { id: ID, userId: USER, status: 'PENDING', expiresAt: { gt: LATER } },
      data: { status: 'REJECTED', decidedAt: LATER },
    })
    expect(mockRun).not.toHaveBeenCalled()
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ actor: 'USER', result: 'REJECTED' }))
  })

  it('cannot reject a proposal that was already confirmed', async () => {
    mockPrisma.pendingAction.findFirst.mockResolvedValue(openRow({ status: 'CONFIRMED' }))
    expect(await rejectPendingActionForUser(USER, ID, LATER)).toEqual({
      ok: false,
      error: 'This proposal was already confirmed',
    })
    expect(mockAudit).not.toHaveBeenCalled()
  })
})
