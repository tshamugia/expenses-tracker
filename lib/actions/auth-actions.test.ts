import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockSignIn, mockPrisma } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockSignIn: vi.fn(),
  mockPrisma: {
    $transaction: vi.fn(async (ops: unknown[]) => ops),
    user: { findUnique: vi.fn(), update: vi.fn() },
    mcpAccessToken: { updateMany: vi.fn() },
    mcpOAuthGrant: { updateMany: vi.fn() },
    mcpOAuthAuthorizationCode: { updateMany: vi.fn() },
  },
}))

vi.mock('@/auth', () => ({ auth: mockAuth, signIn: mockSignIn }))
vi.mock('next-auth', () => ({ AuthError: class AuthError extends Error {} }))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('bcryptjs', () => ({ hash: vi.fn(async () => 'hashed'), compare: vi.fn() }))
vi.mock('@/lib/services/email', () => ({ sendVerificationEmail: vi.fn() }))
vi.mock('@/lib/utils/rate-limit', () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, remaining: 1, retryAfter: 0 })),
  getClientIp: vi.fn(async () => '127.0.0.1'),
}))

import { setUserPassword } from './auth-actions'

const ME = 'user-me'
const GOOD = 'Str0ngPassword'

beforeEach(() => {
  vi.clearAllMocks()
  mockAuth.mockResolvedValue({ user: { id: ME } })
  mockPrisma.user.findUnique.mockResolvedValue({
    email: 'me@example.com',
    hasSetPassword: false,
    password: null,
  })
})

describe('setUserPassword', () => {
  it('rejects a request without a session', async () => {
    mockAuth.mockResolvedValue(null)
    expect(await setUserPassword(GOOD)).toEqual({ success: false, error: 'Unauthorized' })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('refuses to overwrite an existing password', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ hasSetPassword: true, password: 'old-hash' })
    expect(await setUserPassword(GOOD)).toEqual({ success: false, error: 'Password is already set' })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('sets the first password on the session user only', async () => {
    const result = await setUserPassword(GOOD)
    expect(result).toEqual({ success: true, data: undefined })
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: ME },
      select: { email: true, hasSetPassword: true, password: true },
    })
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: ME },
      data: { password: 'hashed', hasSetPassword: true, passwordChangedAt: expect.any(Date) },
    })
  })

  it('ends other sessions and MCP access, then signs this device back in', async () => {
    await setUserPassword(GOOD)
    expect(mockPrisma.mcpAccessToken.updateMany.mock.calls[0][0].where).toEqual({ userId: ME, revokedAt: null })
    expect(mockPrisma.mcpOAuthGrant.updateMany.mock.calls[0][0].where).toEqual({ userId: ME, revokedAt: null })
    expect(mockSignIn).toHaveBeenCalledWith('credentials', {
      email: 'me@example.com',
      password: GOOD,
      redirect: false,
    })
  })

  it('still validates password strength', async () => {
    const result = await setUserPassword('weak')
    expect(result.success).toBe(false)
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })
})
