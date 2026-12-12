'use server'

/**
 * Server Actions for User Settings
 * BUSINESS LOGIC LAYER
 * - Handle user settings and preferences
 * - Notification preferences
 * - Theme settings
 * - Subscription management
 */

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/db/prisma'
import { getAuthUserId } from '@/lib/auth/get-session'
import { isTheme, isValidNotifyBeforeDays } from '@/lib/utils/settings-validation'
import { isBillingEnabled } from '@/lib/utils/billing'
import { actionFailure } from '@/i18n/action-messages'
import { getServerTranslator } from '@/i18n/server-translator'
import type {
  UserSettings,
  UpdateSettingsInput,
  SubscriptionPlanInfo,
  ActionResult,
} from '@/types/settings-types'

/**
 * Helper function to get the current authenticated user ID
 */
async function getCurrentUserId(): Promise<string> {
  return await getAuthUserId()
}

/**
 * Get user settings
 * Creates default settings if none exist
 */
export async function getUserSettings(): Promise<ActionResult<UserSettings>> {
  try {
    const userId = await getCurrentUserId()

    // Try to find existing settings
    let settings = await prisma.notificationPreference.findUnique({
      where: { userId },
    })

    // Create default settings if they don't exist
    if (!settings) {
      settings = await prisma.notificationPreference.create({
        data: {
          userId,
          emailEnabled: true,
          pushEnabled: false,
          notifyBeforeDays: 3,
          theme: 'light',
          defaultCurrency: 'GEL',
          subscriptionPlan: 'free',
          subscriptionStatus: 'active',
        },
      })
    }

    return {
      success: true,
      data: {
        id: settings.id,
        userId: settings.userId,
        emailEnabled: settings.emailEnabled,
        pushEnabled: settings.pushEnabled,
        notifyBeforeDays: settings.notifyBeforeDays,
        theme: isTheme(settings.theme) ? settings.theme : 'light',
        defaultCurrency: (settings.defaultCurrency || 'GEL') as 'GEL' | 'USD' | 'EUR',
        subscriptionPlan: settings.subscriptionPlan as 'free' | 'pro' | 'enterprise',
        subscriptionStatus: settings.subscriptionStatus as 'active' | 'canceled' | 'expired',
      },
    }
  } catch (error) {
    console.error('Error in getUserSettings:', error)
    return await actionFailure('settingsLoadFailed')
  }
}

/**
 * Update user settings
 */
export async function updateUserSettings(
  input: UpdateSettingsInput
): Promise<ActionResult<UserSettings>> {
  try {
    const userId = await getCurrentUserId()

    if (input.notifyBeforeDays !== undefined && !isValidNotifyBeforeDays(input.notifyBeforeDays)) {
      return await actionFailure('invalidLeadTime')
    }
    if (input.theme !== undefined && !isTheme(input.theme)) {
      return await actionFailure('invalidTheme')
    }

    // Ensure settings exist first
    const existingSettings = await prisma.notificationPreference.findUnique({
      where: { userId },
    })

    let settings
    if (existingSettings) {
      // Update existing settings
      settings = await prisma.notificationPreference.update({
        where: { userId },
        data: {
          ...(input.emailEnabled !== undefined && {
            emailEnabled: input.emailEnabled,
          }),
          ...(input.pushEnabled !== undefined && {
            pushEnabled: input.pushEnabled,
          }),
          ...(input.notifyBeforeDays !== undefined && {
            notifyBeforeDays: input.notifyBeforeDays,
          }),
          ...(input.theme !== undefined && { theme: input.theme }),
          ...(input.defaultCurrency !== undefined && { defaultCurrency: input.defaultCurrency }),
        },
      })
    } else {
      // Create new settings with provided values
      settings = await prisma.notificationPreference.create({
        data: {
          userId,
          emailEnabled: input.emailEnabled ?? true,
          pushEnabled: input.pushEnabled ?? false,
          notifyBeforeDays: input.notifyBeforeDays ?? 3,
          theme: input.theme ?? 'light',
          defaultCurrency: input.defaultCurrency ?? 'GEL',
          subscriptionPlan: 'free',
          subscriptionStatus: 'active',
        },
      })
    }

    revalidatePath('/settings')
    revalidatePath('/dashboard')
    // The default currency is read in the private layout to pre-fill forms
    if (input.defaultCurrency !== undefined) {
      revalidatePath('/', 'layout')
    }

    return {
      success: true,
      data: {
        id: settings.id,
        userId: settings.userId,
        emailEnabled: settings.emailEnabled,
        pushEnabled: settings.pushEnabled,
        notifyBeforeDays: settings.notifyBeforeDays,
        theme: isTheme(settings.theme) ? settings.theme : 'light',
        defaultCurrency: (settings.defaultCurrency || 'GEL') as 'GEL' | 'USD' | 'EUR',
        subscriptionPlan: settings.subscriptionPlan as 'free' | 'pro' | 'enterprise',
        subscriptionStatus: settings.subscriptionStatus as 'active' | 'canceled' | 'expired',
      },
    }
  } catch (error) {
    console.error('Error in updateUserSettings:', error)
    return await actionFailure('settingsUpdateFailed')
  }
}

/**
 * Get available subscription plans
 * Returns same structure as landing page pricing
 */
export async function getSubscriptionPlans(): Promise<
  ActionResult<SubscriptionPlanInfo[]>
> {
  try {
    // Plan texts are shared with the landing page (Landing.pricing)
    const [t, ts] = await Promise.all([
      getServerTranslator('Landing'),
      getServerTranslator('SubscriptionPlans'),
    ])
    const features = (key: 'starter' | 'pro' | 'business', count: number) =>
      Array.from({ length: count }, (_, i) =>
        t(`pricing.${key}.features.f${i + 1}` as 'pricing.pro.features.f1')
      )
    const plans: SubscriptionPlanInfo[] = [
      {
        key: 'starter',
        name: t('pricing.starter.name'),
        price: t('pricing.starter.price'),
        description: t('pricing.starter.description'),
        features: features('starter', 4),
        cta: ts('ctaCurrent'),
        highlighted: false,
      },
      {
        key: 'pro',
        name: t('pricing.pro.name'),
        price: t('pricing.pro.price'),
        period: t('pricing.perMonth'),
        description: t('pricing.pro.description'),
        features: features('pro', 6),
        cta: ts('ctaTrial'),
        highlighted: true,
      },
      {
        key: 'business',
        name: t('pricing.business.name'),
        price: t('pricing.business.price'),
        period: t('pricing.perMonth'),
        description: t('pricing.business.description'),
        features: features('business', 6),
        cta: ts('ctaContact'),
        highlighted: false,
      },
    ]

    return {
      success: true,
      data: plans,
    }
  } catch (error) {
    console.error('Error in getSubscriptionPlans:', error)
    return await actionFailure('plansLoadFailed')
  }
}

/**
 * Upgrade subscription plan (placeholder for now)
 */
export async function upgradeSubscription(
  plan: 'pro' | 'business'
): Promise<ActionResult<{ message: string }>> {
  // Billing is switched off (BILLING_ENABLED unset): plans are hidden in the
  // UI and this public endpoint must not change anything.
  if (!isBillingEnabled()) {
    return await actionFailure('billingDisabled')
  }

  // There is no payment processor yet, so upgrading must not change the plan.
  // Re-enable this once real billing (checkout + webhook) exists.
  void plan
  return await actionFailure('upgradesUnavailable')
}
