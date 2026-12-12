import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    auditLog: {
      create: vi.fn(),
      count: vi.fn(),
      findMany: vi.fn(),
    },
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import { listActivityForUser, recordMcpAudit, summarizeInput } from './mcp-audit'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('summarizeInput', () => {
  it('redacts keys that can carry secrets, at any depth', () => {
    const out = summarizeInput({
      cardholderName: 'A B',
      cardNumber: '4111111111111111',
      nested: { password: 'p', accessToken: 'ext_mcp_x', CVV: '123', amount: 5 },
    })
    expect(out).toEqual({
      cardholderName: 'A B',
      cardNumber: '[redacted]',
      nested: { password: '[redacted]', accessToken: '[redacted]', CVV: '[redacted]', amount: 5 },
    })
    expect(JSON.stringify(out)).not.toMatch(/4111|ext_mcp_x/)
  })

  it('caps strings, arrays and depth and keeps the result JSON-safe', () => {
    const long = 'x'.repeat(500)
    const out = summarizeInput({
      description: long,
      ids: Array.from({ length: 25 }, (_, i) => i),
      deep: { a: { b: { c: { d: 1 } } } },
      date: new Date('2026-12-01T00:00:00Z'),
      skip: undefined,
      fn: () => 1,
      nan: Number.NaN,
    }) as Record<string, unknown>
    expect((out.description as string).length).toBe(201)
    expect(out.ids as unknown[]).toHaveLength(21)
    expect((out.ids as unknown[])[20]).toBe('… +5 more')
    expect(out.deep).toEqual({ a: { b: '[…]' } })
    expect(out.date).toBe('2026-12-01T00:00:00.000Z')
    expect(out.nan).toBeNull()
    expect('skip' in out).toBe(false)
    expect('fn' in out).toBe(false)
  })
})

describe('recordMcpAudit', () => {
  it('stores the call with a redacted payload and CLAUDE as the default actor', async () => {
    mockPrisma.auditLog.create.mockResolvedValue({})
    await recordMcpAudit({
      userId: 'user-1',
      action: 'create_payment_card',
      tokenId: 'tok-1',
      clientName: 'Claude',
      input: { cardNumber: '4111111111111111', nickname: 'Main' },
      result: 'SUCCESS',
    })
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        actor: 'CLAUDE',
        action: 'create_payment_card',
        tokenId: 'tok-1',
        clientName: 'Claude',
        payload: { cardNumber: '[redacted]', nickname: 'Main' },
        result: 'SUCCESS',
        message: null,
      },
    })
  })

  it('truncates long messages', async () => {
    mockPrisma.auditLog.create.mockResolvedValue({})
    await recordMcpAudit({ userId: 'u', action: 'a', result: 'ERROR', message: 'm'.repeat(1000) })
    expect(mockPrisma.auditLog.create.mock.calls[0][0].data.message).toHaveLength(300)
    expect(mockPrisma.auditLog.create.mock.calls[0][0].data.payload).toEqual({})
  })

  it('never throws when the write fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPrisma.auditLog.create.mockRejectedValue(new Error('db down'))
    await expect(recordMcpAudit({ userId: 'u', action: 'a', result: 'SUCCESS' })).resolves.toBeUndefined()
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('listActivityForUser', () => {
  it('scopes to the user, orders newest first and paginates', async () => {
    mockPrisma.auditLog.count.mockResolvedValue(45)
    mockPrisma.auditLog.findMany.mockResolvedValue([{ id: 'a' }])
    const page = await listActivityForUser('user-1', { page: 2 })
    expect(mockPrisma.auditLog.count).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    const args = mockPrisma.auditLog.findMany.mock.calls[0][0]
    expect(args.where).toEqual({ userId: 'user-1' })
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }])
    expect(args.skip).toBe(20)
    expect(args.take).toBe(20)
    expect(args.select).not.toHaveProperty('tokenId')
    expect(page).toEqual({ items: [{ id: 'a' }], page: 2, pageSize: 20, total: 45, hasMore: true })
  })

  it('clamps bad page numbers and page sizes', async () => {
    mockPrisma.auditLog.count.mockResolvedValue(3)
    mockPrisma.auditLog.findMany.mockResolvedValue([])
    const page = await listActivityForUser('user-1', { page: -4, pageSize: 1000 })
    expect(mockPrisma.auditLog.findMany.mock.calls[0][0].skip).toBe(0)
    expect(mockPrisma.auditLog.findMany.mock.calls[0][0].take).toBe(50)
    expect(page.hasMore).toBe(false)
  })
})
