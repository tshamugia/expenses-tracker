import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockSignIn, mockCompare } = vi.hoisted(() => ({
  mockSignIn: vi.fn(),
  mockCompare: vi.fn(),
  mockPrisma: {
    $transaction: vi.fn(async (ops: unknown[]) => ops),
    user: { findUnique: vi.fn(), update: vi.fn() },
    mcpAccessToken: { updateMany: vi.fn() },
    mcpOAuthGrant: { updateMany: vi.fn() },
    mcpOAuthAuthorizationCode: { updateMany: vi.fn() },
  },
}))

let currentUser = 'user-me'
vi.mock('@/auth', () => ({ auth: vi.fn(), signIn: mockSignIn }))
vi.mock('@/lib/auth/get-session', () => ({ getAuthUserId: vi.fn(async () => currentUser) }))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/services/currency', () => ({ getMainCurrencyRates: vi.fn() }))
vi.mock('bcryptjs', () => ({ hash: vi.fn(async () => 'hashed'), compare: mockCompare }))

import { setPassword, updateUserProfile } from './user-actions'

const GOOD = 'Str0ngPassword'
let seq = 0

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = `user-${++seq}` // fresh rate-limit bucket per test
  mockPrisma.user.findUnique.mockResolvedValue({ email: 'me@example.com', password: 'old-hash' })
  mockPrisma.user.update.mockResolvedValue({
    id: currentUser,
    email: 'me@example.com',
    name: 'Me',
    image: null,
    hasSetPassword: true,
    createdAt: new Date(),
    accounts: [],
  })
  mockCompare.mockResolvedValue(true)
})

describe('updateUserProfile', () => {
  it('never changes the email directly', async () => {
    await updateUserProfile({ name: 'Me', email: 'attacker@example.com' } as never)
    expect(mockPrisma.user.update.mock.calls[0][0].data).toEqual({ name: 'Me' })
  })
})

describe('setPassword', () => {
  it('stamps the change, revokes MCP access and keeps this device signed in', async () => {
    const result = await setPassword({ currentPassword: 'Old1Password', newPassword: GOOD, confirmPassword: GOOD })

    expect(result.success).toBe(true)
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: currentUser },
      data: { password: 'hashed', hasSetPassword: true, passwordChangedAt: expect.any(Date) },
    })
    expect(mockPrisma.mcpOAuthGrant.updateMany.mock.calls[0][0].where).toEqual({ userId: currentUser, revokedAt: null })
    expect(mockSignIn).toHaveBeenCalledWith('credentials', {
      email: 'me@example.com',
      password: GOOD,
      redirect: false,
    })
  })

  it('stops guessing the current password after the limit', async () => {
    mockCompare.mockResolvedValue(false)
    const results: Awaited<ReturnType<typeof setPassword>>[] = []
    for (let i = 0; i < 6; i++) {
      results.push(await setPassword({ currentPassword: `Guess${i}Password`, newPassword: GOOD, confirmPassword: GOOD }))
    }
    expect(results.at(-1)).toEqual({ success: false, error: 'Too many attempts. Please try again later.' })
    expect(mockCompare).toHaveBeenCalledTimes(5)
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
  })

  it('applies the shared password strength rules', async () => {
    const result = await setPassword({ currentPassword: 'Old1Password', newPassword: 'weakpassword', confirmPassword: 'weakpassword' })
    expect(result.success).toBe(false)
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
  })
})
