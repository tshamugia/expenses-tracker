import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockGetAuthUserId } = vi.hoisted(() => ({
  mockPrisma: { notificationPreference: { upsert: vi.fn(), update: vi.fn() } },
  mockGetAuthUserId: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/auth/get-session', () => ({ getAuthUserId: mockGetAuthUserId }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { upgradeSubscription } from './settings-actions'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetAuthUserId.mockResolvedValue('user-1')
})

describe('upgradeSubscription', () => {
  it('does not change the plan while there is no billing', async () => {
    const result = await upgradeSubscription('pro')

    expect(result).toEqual({ success: false, error: 'Plan upgrades are not available yet.' })
    expect(mockPrisma.notificationPreference.upsert).not.toHaveBeenCalled()
    expect(mockPrisma.notificationPreference.update).not.toHaveBeenCalled()
  })
})
