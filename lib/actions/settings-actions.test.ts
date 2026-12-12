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

import { getUserSettings, updateUserSettings, upgradeSubscription } from './settings-actions'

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

describe('updateUserSettings: reminder lead time', () => {
  it('saves a lead time inside 0..14 days', async () => {
    const result = await updateUserSettings({ notifyBeforeDays: 7 })

    expect(result.success).toBe(true)
    expect(mockPrisma.notificationPreference.update).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      data: { notifyBeforeDays: 7 },
    })
  })

  it('accepts both ends of the range', async () => {
    await updateUserSettings({ notifyBeforeDays: 0 })
    await updateUserSettings({ notifyBeforeDays: 14 })

    expect(mockPrisma.notificationPreference.update).toHaveBeenCalledTimes(2)
  })

  it.each([-1, 15, 2.5, Number.NaN])('rejects %s without writing', async (days) => {
    const result = await updateUserSettings({ notifyBeforeDays: days })

    expect(result).toEqual({ success: false, error: 'Invalid reminder lead time' })
    expect(mockPrisma.notificationPreference.update).not.toHaveBeenCalled()
    expect(mockPrisma.notificationPreference.create).not.toHaveBeenCalled()
  })

  it('stores the lead time when the user has no settings row yet', async () => {
    mockPrisma.notificationPreference.findUnique.mockResolvedValue(null)
    mockPrisma.notificationPreference.create.mockResolvedValue({ ...SETTINGS, notifyBeforeDays: 5 })

    const result = await updateUserSettings({ notifyBeforeDays: 5 })

    expect(result.success && result.data.notifyBeforeDays).toBe(5)
    const data = mockPrisma.notificationPreference.create.mock.calls[0][0].data
    expect(data.notifyBeforeDays).toBe(5)
    expect(data).not.toHaveProperty('smsEnabled')
  })
})

describe('updateUserSettings: theme', () => {
  it('saves a valid theme', async () => {
    await updateUserSettings({ theme: 'system' })

    expect(mockPrisma.notificationPreference.update).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      data: { theme: 'system' },
    })
  })

  it('rejects an unknown theme without writing', async () => {
    const result = await updateUserSettings({ theme: 'neon' as never })

    expect(result).toEqual({ success: false, error: 'Invalid theme' })
    expect(mockPrisma.notificationPreference.update).not.toHaveBeenCalled()
  })
})

describe('getUserSettings', () => {
  it('does not expose the unused SMS flag', async () => {
    const result = await getUserSettings()

    expect(result.success).toBe(true)
    expect(result.success && result.data).not.toHaveProperty('smsEnabled')
  })

  it('falls back to light for an unknown stored theme', async () => {
    mockPrisma.notificationPreference.findUnique.mockResolvedValue({ ...SETTINGS, theme: 'weird' })

    const result = await getUserSettings()

    expect(result.success && result.data.theme).toBe('light')
  })

  it('creates default settings without writing the SMS flag', async () => {
    mockPrisma.notificationPreference.findUnique.mockResolvedValue(null)
    mockPrisma.notificationPreference.create.mockResolvedValue(SETTINGS)

    await getUserSettings()

    const data = mockPrisma.notificationPreference.create.mock.calls[0][0].data
    expect(data).not.toHaveProperty('smsEnabled')
    expect(data.notifyBeforeDays).toBe(3)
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
