import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, revalidatePath } = vi.hoisted(() => ({
  mockPrisma: {
    notificationPreference: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  },
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('next/cache', () => ({ revalidatePath }))
vi.mock('@/lib/auth/get-session', () => ({ getAuthUserId: vi.fn().mockResolvedValue('user-1') }))

import { updateUserSettings } from './settings-actions'

const SETTINGS = {
  id: 's1',
  userId: 'user-1',
  emailEnabled: true,
  smsEnabled: false,
  pushEnabled: false,
  notifyBeforeDays: 3,
  theme: 'light',
  defaultCurrency: 'USD',
  subscriptionPlan: 'free',
  subscriptionStatus: 'active',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.notificationPreference.findUnique.mockResolvedValue(SETTINGS)
  mockPrisma.notificationPreference.update.mockResolvedValue(SETTINGS)
})

describe('updateUserSettings', () => {
  it('revalidates the private layout when the default currency changes', async () => {
    const result = await updateUserSettings({ defaultCurrency: 'USD' })

    expect(result.success).toBe(true)
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout')
  })

  it('does not revalidate the layout for other settings', async () => {
    await updateUserSettings({ theme: 'dark' })

    expect(revalidatePath).not.toHaveBeenCalledWith('/', 'layout')
  })
})
