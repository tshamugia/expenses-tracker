'use server'

/**
 * Server Actions for User Profile
 * BUSINESS LOGIC LAYER
 * - Handle user profile updates
 * - Password management
 * - Avatar uploads
 * - User statistics
 */

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/db/prisma'
import { getAuthUserId } from '@/lib/auth/get-session'
import { getMainCurrencyRates } from '@/lib/services/currency'
import { convertCurrency, type Currency } from '@/lib/utils/currency-conversion'
import { validatePassword } from '@/lib/utils/password-validation'
import { checkRateLimit } from '@/lib/utils/rate-limit'
import { RATE_LIMIT_CHANGE_PASSWORD } from '@/lib/constants/app-config'
import { applyPasswordChange } from '@/lib/services/account-security'
import { reissueSessionAfterPasswordChange } from '@/lib/auth/reissue-session'
import { getServerTranslator } from '@/i18n/server-translator'
import { validateAvatarDataUrl } from '@/lib/utils/avatar'
import type {
  UserProfile,
  UpdateProfileInput,
  SetPasswordInput,
  UserStats,
  ActionResult,
} from '@/types/user-types'

/**
 * Helper function to get the current authenticated user ID
 */
async function getCurrentUserId(): Promise<string> {
  return await getAuthUserId()
}

/**
 * Get current user profile
 */
export async function getUserProfile(): Promise<ActionResult<UserProfile>> {
  try {
    const userId = await getCurrentUserId()

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        image: true,
        hasSetPassword: true,
        createdAt: true,
        accounts: {
          select: {
            provider: true,
          },
        },
      },
    })

    if (!user) {
      return {
        success: false,
        error: 'User not found',
      }
    }

    return {
      success: true,
      data: {
        id: user.id,
        email: user.email,
        name: user.name,
        image: user.image,
        provider: user.accounts[0]?.provider || null,
        hasPassword: user.hasSetPassword,
        createdAt: user.createdAt,
      },
    }
  } catch (error) {
    console.error('Error in getUserProfile:', error)
    return {
      success: false,
      error: 'Failed to load user profile',
    }
  }
}

/**
 * Update user profile (name, avatar).
 * The email is not editable here: changing it goes through
 * requestEmailChange / confirmEmailChange, which verify the new address first.
 */
export async function updateUserProfile(
  input: UpdateProfileInput
): Promise<ActionResult<UserProfile>> {
  try {
    const userId = await getCurrentUserId()

    // A new avatar must be a small raster data URL (the browser resizes it
    // before upload). Any other string is only accepted when it is the image
    // already stored (e.g. an OAuth provider's URL sent back unchanged).
    let image = input.image
    if (typeof image === 'string' && image !== '') {
      const check = validateAvatarDataUrl(image)
      if (check !== 'ok') {
        const current = await prisma.user.findUnique({
          where: { id: userId },
          select: { image: true },
        })
        if (current?.image === image) {
          image = undefined // unchanged: nothing to write
        } else {
          const t = await getServerTranslator('AvatarUpload')
          return {
            success: false,
            error: check === 'too-large' ? t('errorTooLarge') : t('errorInvalid'),
          }
        }
      }
    } else if (image === '') {
      image = null
    }

    // Update user
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(image !== undefined && { image }),
      },
      select: {
        id: true,
        email: true,
        name: true,
        image: true,
        hasSetPassword: true,
        createdAt: true,
        accounts: {
          select: {
            provider: true,
          },
        },
      },
    })

    revalidatePath('/profile')

    return {
      success: true,
      data: {
        id: updatedUser.id,
        email: updatedUser.email,
        name: updatedUser.name,
        image: updatedUser.image,
        provider: updatedUser.accounts[0]?.provider || null,
        hasPassword: updatedUser.hasSetPassword,
        createdAt: updatedUser.createdAt,
      },
    }
  } catch (error) {
    console.error('Error in updateUserProfile:', error)
    return {
      success: false,
      error: 'Failed to update profile',
    }
  }
}

/**
 * Set or change password
 */
export async function setPassword(
  input: SetPasswordInput
): Promise<ActionResult<{ message: string }>> {
  try {
    const userId = await getCurrentUserId()

    // Shares the budget with changePassword so neither path allows
    // unlimited guesses of the current password.
    const rate = checkRateLimit(
      `change-password:${userId}`,
      RATE_LIMIT_CHANGE_PASSWORD.limit,
      RATE_LIMIT_CHANGE_PASSWORD.windowMs
    )
    if (!rate.allowed) {
      return { success: false, error: 'Too many attempts. Please try again later.' }
    }

    // Validate new password
    const validation = validatePassword(input.newPassword)
    if (!validation.isValid) {
      return { success: false, error: validation.error! }
    }

    // Validate confirm password
    if (input.newPassword !== input.confirmPassword) {
      return {
        success: false,
        error: 'Passwords do not match',
      }
    }

    // Get user with current password
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, password: true },
    })

    if (!user) {
      return {
        success: false,
        error: 'User not found',
      }
    }

    // If user already has a password, verify current password
    if (user.password && input.currentPassword) {
      const { compare } = await import('bcryptjs')
      const isValidPassword = await compare(input.currentPassword, user.password)

      if (!isValidPassword) {
        return {
          success: false,
          error: 'Current password is incorrect',
        }
      }
    } else if (user.password && !input.currentPassword) {
      return {
        success: false,
        error: 'Current password is required',
      }
    }

    // Hash new password
    const { hash } = await import('bcryptjs')
    const hashedPassword = await hash(input.newPassword, 12)

    // Update password; other sessions and MCP tokens are ended
    await applyPasswordChange(userId, {
      password: hashedPassword,
      hasSetPassword: true,
    })
    await reissueSessionAfterPasswordChange(user.email, input.newPassword)

    revalidatePath('/profile')

    return {
      success: true,
      data: {
        message: user.password ? 'Password changed successfully' : 'Password set successfully',
      },
    }
  } catch (error) {
    console.error('Error in setPassword:', error)
    return {
      success: false,
      error: 'Failed to set password',
    }
  }
}

/**
 * Get user statistics
 */
export async function getUserStats(): Promise<ActionResult<UserStats>> {
  try {
    const userId = await getCurrentUserId()

    // Resolve the user's preferred display currency (no hardcoded default here)
    const preference = await prisma.notificationPreference.findUnique({
      where: { userId },
      select: { defaultCurrency: true },
    })
    const displayCurrency = (preference?.defaultCurrency || 'GEL') as Currency

    // Fetch each expense's amount + currency (can't SUM across mixed currencies in SQL)
    const [expenses, cardsCount, rates] = await Promise.all([
      prisma.expense.findMany({
        where: { userId },
        select: { amount: true, currency: true },
      }),
      prisma.paymentCard.count({ where: { userId } }),
      getMainCurrencyRates(),
    ])

    // Convert every expense into the display currency, then sum
    const totalAmount = expenses.reduce((sum, expense) => {
      const converted = convertCurrency(
        Number(expense.amount),
        (expense.currency || 'GEL') as Currency,
        displayCurrency,
        rates.usd,
        rates.eur
      )
      return sum + converted
    }, 0)

    return {
      success: true,
      data: {
        totalExpenses: expenses.length,
        totalAmount,
        totalCards: cardsCount,
        currency: displayCurrency,
      },
    }
  } catch (error) {
    console.error('Error in getUserStats:', error)
    return {
      success: false,
      error: 'Failed to load user statistics',
    }
  }
}

/**
 * Delete user avatar
 */
export async function deleteUserAvatar(): Promise<ActionResult<UserProfile>> {
  try {
    const userId = await getCurrentUserId()

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { image: null },
      select: {
        id: true,
        email: true,
        name: true,
        image: true,
        hasSetPassword: true,
        createdAt: true,
        accounts: {
          select: {
            provider: true,
          },
        },
      },
    })

    revalidatePath('/profile')

    return {
      success: true,
      data: {
        id: updatedUser.id,
        email: updatedUser.email,
        name: updatedUser.name,
        image: updatedUser.image,
        provider: updatedUser.accounts[0]?.provider || null,
        hasPassword: updatedUser.hasSetPassword,
        createdAt: updatedUser.createdAt,
      },
    }
  } catch (error) {
    console.error('Error in deleteUserAvatar:', error)
    return {
      success: false,
      error: 'Failed to delete avatar',
    }
  }
}
