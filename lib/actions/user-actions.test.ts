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

describe('updateUserProfile — avatar', () => {
  const SMALL = 'data:image/webp;base64,UklGRhYAAABXRUJQ'

  it('stores a small resized avatar for the signed-in user', async () => {
    const result = await updateUserProfile({ image: SMALL })

    expect(result.success).toBe(true)
    expect(mockPrisma.user.update.mock.calls[0][0]).toMatchObject({
      where: { id: currentUser },
      data: { image: SMALL },
    })
  })

  it('refuses an oversized image with a friendly message and writes nothing', async () => {
    const result = await updateUserProfile({
      image: `data:image/jpeg;base64,${'A'.repeat(400_000)}`,
    })

    expect(result).toEqual({
      success: false,
      error: 'The photo is too large to save. Please try another one.',
    })
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('refuses a non-raster or malformed image', async () => {
    const result = await updateUserProfile({ image: 'data:image/svg+xml;base64,PHN2Zz4=' })

    expect(result.success).toBe(false)
    expect(result.success === false && result.error).toContain("can't be used as an avatar")
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('accepts the stored OAuth avatar URL sent back unchanged without rewriting it', async () => {
    const url = 'https://lh3.googleusercontent.com/a/photo'
    mockPrisma.user.findUnique.mockResolvedValue({ image: url })

    const result = await updateUserProfile({ name: 'Me', image: url })

    expect(result.success).toBe(true)
    expect(mockPrisma.user.update.mock.calls[0][0].data).toEqual({ name: 'Me' })
  })

  it('refuses an arbitrary new URL as the avatar', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ image: null })

    const result = await updateUserProfile({ image: 'https://example.com/tracker.png' })

    expect(result.success).toBe(false)
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('treats an empty string as removing the avatar', async () => {
    await updateUserProfile({ image: '' })
    expect(mockPrisma.user.update.mock.calls[0][0].data).toEqual({ image: null })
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
