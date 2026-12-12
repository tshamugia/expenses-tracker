import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockPrisma, mockCompare } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockCompare: vi.fn(),
  mockPrisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    passwordResetToken: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}))

vi.mock('@/auth', () => ({ auth: mockAuth }))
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
    mockPrisma.user.findUnique.mockResolvedValue({ password: 'old-hash' })
    mockCompare.mockResolvedValue(true)

    const result = await changePassword('Old1Password', GOOD)

    expect(result).toEqual({ success: true, data: undefined })
    expect(mockPrisma.user.findUnique.mock.calls[0][0].where).toEqual({ id: ME })
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: ME },
      data: { password: 'hashed' },
    })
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
