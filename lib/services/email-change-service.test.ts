import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockCompare, mockSendVerificationEmail } = vi.hoisted(() => ({
  mockCompare: vi.fn(),
  mockSendVerificationEmail: vi.fn(),
  mockPrisma: {
    $transaction: vi.fn(async (ops: unknown[]) => ops),
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    emailVerificationToken: { create: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    passwordResetToken: { updateMany: vi.fn() },
  },
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('bcryptjs', () => ({ compare: mockCompare }))
vi.mock('@/lib/services/email', () => ({ sendVerificationEmail: mockSendVerificationEmail }))

import { confirmEmailChange, requestEmailChange } from './email-change-service'
import { hashCodeWithSalt } from '@/lib/utils/token'
import { EMAIL_CHANGE_CODE_MAX_ATTEMPTS } from '@/lib/constants/app-config'

let userSeq = 0
let ME = ''

beforeEach(() => {
  vi.clearAllMocks()
  // The rate limiter is in-memory and keyed by user, so use a fresh user per test.
  ME = `user-${++userSeq}`
  mockPrisma.user.findUnique.mockResolvedValue({ email: 'old@example.com', name: 'Me', password: 'hash' })
  mockPrisma.user.findFirst.mockResolvedValue(null)
  mockPrisma.emailVerificationToken.findMany.mockResolvedValue([])
  mockCompare.mockResolvedValue(true)
  mockSendVerificationEmail.mockResolvedValue({ success: true })
})

describe('requestEmailChange', () => {
  it('emails a code to the new address without changing the account email', async () => {
    const result = await requestEmailChange(ME, ' new@example.com ', 'Current1Password')

    expect(result).toEqual({ success: true, data: { email: 'new@example.com' } })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
    const created = mockPrisma.emailVerificationToken.create.mock.calls[0][0].data
    expect(created).toMatchObject({ email: 'new@example.com', userId: ME, used: false })
    const sent = mockSendVerificationEmail.mock.calls[0][0]
    expect(sent).toMatchObject({ email: 'new@example.com', purpose: 'email-change' })
    // Only a salted hash of the emailed code is stored.
    expect(created.token).not.toContain(sent.code)
  })

  it('requires the current password when the account has one', async () => {
    mockCompare.mockResolvedValue(false)
    expect(await requestEmailChange(ME, 'new@example.com', 'Wrong1Password')).toEqual({
      success: false,
      error: 'Current password is incorrect',
    })
    expect(await requestEmailChange(ME, 'new@example.com')).toMatchObject({ success: false })
    expect(mockPrisma.emailVerificationToken.create).not.toHaveBeenCalled()
  })

  it('does not ask for a password on accounts without one', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ email: 'old@example.com', name: null, password: null })
    expect((await requestEmailChange(ME, 'new@example.com')).success).toBe(true)
    expect(mockCompare).not.toHaveBeenCalled()
  })

  it('refuses an address already used by another account', async () => {
    mockPrisma.user.findFirst.mockResolvedValue({ id: 'someone-else' })
    expect(await requestEmailChange(ME, 'Taken@example.com', 'Current1Password')).toEqual({
      success: false,
      error: 'Email is already in use',
    })
    expect(mockPrisma.user.findFirst.mock.calls[0][0].where).toEqual({
      email: { equals: 'Taken@example.com', mode: 'insensitive' },
      NOT: { id: ME },
    })
    expect(mockSendVerificationEmail).not.toHaveBeenCalled()
  })

  it('rejects malformed addresses', async () => {
    expect((await requestEmailChange(ME, 'not-an-email', 'Current1Password')).success).toBe(false)
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled()
  })
})

describe('confirmEmailChange', () => {
  const pendingFor = (email: string, code: string) => [
    { id: 'tok-1', email, token: hashCodeWithSalt(code), userId: ME, used: false },
  ]

  it('switches the email only with the right code', async () => {
    mockPrisma.emailVerificationToken.findMany.mockResolvedValue(pendingFor('new@example.com', '123456'))

    expect(await confirmEmailChange(ME, '654321')).toEqual({ success: false, error: 'Invalid or expired code' })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()

    const result = await confirmEmailChange(ME, '123456')

    expect(result).toEqual({ success: true, data: { email: 'new@example.com' } })
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: ME },
      data: { email: 'new@example.com', emailVerified: expect.any(Date) },
    })
    expect(mockPrisma.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: { email: 'old@example.com', used: false },
      data: { used: true },
    })
  })

  it('only looks at codes issued to the session user', async () => {
    await confirmEmailChange(ME, '123456')
    expect(mockPrisma.emailVerificationToken.findMany.mock.calls[0][0].where).toMatchObject({
      userId: ME,
      used: false,
    })
  })

  it('cancels the pending change after too many wrong codes', async () => {
    mockPrisma.emailVerificationToken.findMany.mockResolvedValue(pendingFor('new@example.com', '123456'))
    for (let i = 0; i < EMAIL_CHANGE_CODE_MAX_ATTEMPTS; i++) {
      await confirmEmailChange(ME, String(200000 + i))
    }

    const blocked = await confirmEmailChange(ME, '123456')

    expect(blocked).toEqual({ success: false, error: 'Too many attempts. Please try again later.' })
    expect(mockPrisma.emailVerificationToken.updateMany).toHaveBeenCalledWith({
      where: { userId: ME, used: false },
      data: { used: true },
    })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('refuses when the address was taken in the meantime', async () => {
    mockPrisma.emailVerificationToken.findMany.mockResolvedValue(pendingFor('new@example.com', '123456'))
    mockPrisma.user.findFirst.mockResolvedValue({ id: 'someone-else' })

    expect(await confirmEmailChange(ME, '123456')).toEqual({ success: false, error: 'Email is already in use' })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })
})
