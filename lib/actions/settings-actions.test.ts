import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, revalidatePath } = vi.hoisted(() => ({
  mockPrisma: {
    notificationPreference: {
      findUnique: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
    },
  },
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('next/cache', () => ({ revalidatePath }))
vi.mock('@/lib/auth/get-session', () => ({ getAuthUserId: vi.fn().mockResolvedValue('user-1') }))

import { updateUserSettings, upgradeSubscription } from './settings-actions'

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

describe('upgradeSubscription', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('refuses and touches nothing when billing is off', async () => {
    vi.stubEnv('BILLING_ENABLED', undefined)

    const result = await upgradeSubscription('business')

    expect(result).toEqual({ success: false, error: 'Billing is not enabled.' })
    expect(mockPrisma.notificationPreference.findUnique).not.toHaveBeenCalled()
    expect(mockPrisma.notificationPreference.upsert).not.toHaveBeenCalled()
    expect(mockPrisma.notificationPreference.update).not.toHaveBeenCalled()
    expect(mockPrisma.notificationPreference.create).not.toHaveBeenCalled()
  })

  it('still does not change the plan with billing on (no payment provider yet)', async () => {
    vi.stubEnv('BILLING_ENABLED', 'true')
    const result = await upgradeSubscription('pro')

    expect(result).toEqual({ success: false, error: 'Plan upgrades are not available yet.' })
    expect(mockPrisma.notificationPreference.upsert).not.toHaveBeenCalled()
    expect(mockPrisma.notificationPreference.update).not.toHaveBeenCalled()
  })
})
