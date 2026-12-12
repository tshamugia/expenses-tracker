import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockSignIn, mockPrisma, mockCompare } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockSignIn: vi.fn(),
  mockCompare: vi.fn(),
  mockPrisma: {
    $transaction: vi.fn(async (ops: unknown[]) => ops),
    user: { findUnique: vi.fn(), update: vi.fn() },
    passwordResetToken: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    mcpAccessToken: { updateMany: vi.fn() },
    mcpOAuthGrant: { updateMany: vi.fn() },
    mcpOAuthAuthorizationCode: { updateMany: vi.fn() },
  },
}))

vi.mock('@/auth', () => ({ auth: mockAuth, signIn: mockSignIn }))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('bcryptjs', () => ({ hash: vi.fn(async () => 'hashed'), compare: mockCompare }))
vi.mock('@/lib/services/email', () => ({
  sendPasswordResetEmail: vi.fn(async () => ({ success: true })),
}))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }))
// Real in-memory limiter; only the request IP is stubbed.
vi.mock('@/lib/utils/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/rate-limit')>()),
  getClientIp: vi.fn(async () => '127.0.0.1'),
}))

import {
  changePassword,
  requestPasswordReset,
  resetPasswordWithCode,
} from './password-reset-actions'
import { hashCode } from '@/lib/utils/token'
import { RESET_CODE_MAX_ATTEMPTS } from '@/lib/constants/app-config'

const ME = 'user-me'
const GOOD = 'Str0ngPassword'

beforeEach(() => {
  vi.clearAllMocks()
  mockAuth.mockResolvedValue({ user: { id: ME } })
  mockPrisma.passwordResetToken.findFirst.mockResolvedValue(null)
})

describe('requestPasswordReset', () => {
  it('stores only a hash of the emailed code', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ email: 'a@example.com', name: 'A' })

    await requestPasswordReset('a@example.com')

    const stored = mockPrisma.passwordResetToken.create.mock.calls[0][0].data.token as string
    expect(stored).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('resetPasswordWithCode', () => {
  it('looks the code up by its hash', async () => {
    await resetPasswordWithCode('hash@example.com', '123456', GOOD)
    expect(mockPrisma.passwordResetToken.findFirst.mock.calls[0][0].where.token).toBe(
      hashCode('123456')
    )
  })

  it('invalidates outstanding codes after too many wrong attempts', async () => {
    const email = 'brute@example.com'
    for (let i = 0; i < RESET_CODE_MAX_ATTEMPTS; i++) {
      const r = await resetPasswordWithCode(email, String(100000 + i), GOOD)
      expect(r).toEqual({ success: false, error: 'Invalid or expired code' })
    }

    const blocked = await resetPasswordWithCode(email, '999999', GOOD)

    expect(blocked).toEqual({ success: false, error: 'Too many attempts. Please try again later.' })
    expect(mockPrisma.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: { email, used: false },
      data: { used: true },
    })
    expect(mockPrisma.passwordResetToken.findFirst).toHaveBeenCalledTimes(RESET_CODE_MAX_ATTEMPTS)
  })

  it('stamps the password change and revokes every session and MCP token', async () => {
    mockPrisma.passwordResetToken.findFirst.mockResolvedValue({ id: 'tok-1' })
    mockPrisma.user.findUnique.mockResolvedValue({ id: ME, emailVerified: null })

    const result = await resetPasswordWithCode('reset-ok@example.com', '123456', GOOD)

    expect(result).toEqual({ success: true, data: undefined })
    const update = mockPrisma.user.update.mock.calls[0][0]
    expect(update.where).toEqual({ id: ME })
    expect(update.data).toMatchObject({ password: 'hashed', hasSetPassword: true })
    expect(update.data.passwordChangedAt).toBeInstanceOf(Date)
    expect(update.data.emailVerified).toBeInstanceOf(Date)
    expect(mockPrisma.mcpAccessToken.updateMany.mock.calls[0][0].where).toEqual({ userId: ME, revokedAt: null })
    expect(mockPrisma.mcpOAuthGrant.updateMany.mock.calls[0][0].where).toEqual({ userId: ME, revokedAt: null })
    // Reset happens signed out: nobody is signed back in.
    expect(mockSignIn).not.toHaveBeenCalled()
  })

  it('counts attempts per email regardless of letter case', async () => {
    for (let i = 0; i < RESET_CODE_MAX_ATTEMPTS; i++) {
      await resetPasswordWithCode('Case@Example.com', String(200000 + i), GOOD)
    }
    const blocked = await resetPasswordWithCode('case@example.com', '999999', GOOD)
    expect(blocked.success).toBe(false)
  })
})

describe('changePassword', () => {
  it('rejects a request without a session', async () => {
    mockAuth.mockResolvedValue(null)
    expect(await changePassword('Old1Password', GOOD)).toEqual({ success: false, error: 'Unauthorized' })
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled()
  })

  it('changes the session user’s password after checking the current one', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ email: 'me@example.com', password: 'old-hash' })
    mockCompare.mockResolvedValue(true)

    const result = await changePassword('Old1Password', GOOD)

    expect(result).toEqual({ success: true, data: undefined })
    expect(mockPrisma.user.findUnique.mock.calls[0][0].where).toEqual({ id: ME })
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: ME },
      data: { password: 'hashed', passwordChangedAt: expect.any(Date) },
    })
  })

  it('ends other sessions and MCP access but keeps this device signed in', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ email: 'me@example.com', password: 'old-hash' })
    mockCompare.mockResolvedValue(true)

    await changePassword('Old1Password', GOOD)

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mockPrisma.mcpAccessToken.updateMany).toHaveBeenCalledWith({
      where: { userId: ME, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    })
    expect(mockPrisma.mcpOAuthGrant.updateMany).toHaveBeenCalledWith({
      where: { userId: ME, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    })
    expect(mockPrisma.mcpOAuthAuthorizationCode.updateMany).toHaveBeenCalledWith({
      where: { userId: ME, usedAt: null },
      data: { usedAt: expect.any(Date) },
    })
    expect(mockSignIn).toHaveBeenCalledWith('credentials', {
      email: 'me@example.com',
      password: GOOD,
      redirect: false,
    })
  })

  it('changes nothing when the current password is wrong', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-wrong' } })
    mockPrisma.user.findUnique.mockResolvedValue({ email: 'me@example.com', password: 'old-hash' })
    mockCompare.mockResolvedValue(false)

    await changePassword('Wrong1Password', GOOD)

    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    expect(mockSignIn).not.toHaveBeenCalled()
  })

  it('stops guessing the current password after the limit', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-guesser' } })
    mockPrisma.user.findUnique.mockResolvedValue({ password: 'old-hash' })
    mockCompare.mockResolvedValue(false)

    const results: Awaited<ReturnType<typeof changePassword>>[] = []
    for (let i = 0; i < 6; i++) results.push(await changePassword(`Guess${i}Password`, GOOD))

    expect(results.at(-1)).toEqual({ success: false, error: 'Too many attempts. Please try again later.' })
    expect(mockCompare).toHaveBeenCalledTimes(5)
  })
})
