'use server'

import { hash } from 'bcryptjs'
import { auth, signIn } from '@/auth'
import prisma from '@/lib/db/prisma'
import { revalidatePath } from 'next/cache'
import { AuthError, CredentialsSignin } from 'next-auth'
import { CREDENTIALS_ERROR_CODES } from '@/lib/auth/verify-credentials'
import { validatePassword } from '@/lib/utils/password-validation'
import { checkRateLimit, getClientIp } from '@/lib/utils/rate-limit'
import { generateSixDigitCode } from '@/lib/utils/token'
import { sendVerificationEmail } from '@/lib/services/email'
import { applyPasswordChange } from '@/lib/services/account-security'
import { reissueSessionAfterPasswordChange } from '@/lib/auth/reissue-session'
import {
  EMAIL_VERIFICATION_TOKEN_EXPIRY_MINUTES,
  RATE_LIMIT_SIGNUP,
} from '@/lib/constants/app-config'

export type ActionResult<T = void> =
  | { success: true; data: T }
  | { success: false; error: string; code?: string }

/**
 * Set the first password for the signed-in user (e.g. a Google OAuth user).
 * Only allowed while the account has no password yet; changing an existing
 * password goes through changePassword (current password required) or the
 * emailed reset code.
 */
export async function setUserPassword(
  password: string
): Promise<ActionResult> {
  try {
    const session = await auth()
    const userId = session?.user?.id
    if (!userId) {
      return { success: false, error: 'Unauthorized' }
    }

    const current = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, hasSetPassword: true, password: true },
    })
    if (!current) {
      return { success: false, error: 'Unauthorized' }
    }
    if (current.hasSetPassword || current.password) {
      return { success: false, error: 'Password is already set' }
    }

    // Validate password strength
    const validation = validatePassword(password)
    if (!validation.isValid) {
      return {
        success: false,
        error: validation.error!,
      }
    }

    // Hash password
    const hashedPassword = await hash(password, 12)

    // Update user with password; other sessions and MCP tokens are ended
    await applyPasswordChange(userId, {
      password: hashedPassword,
      hasSetPassword: true,
    })
    await reissueSessionAfterPasswordChange(current.email, password)

    revalidatePath('/profile')
    revalidatePath('/dashboard')

    return { success: true, data: undefined }
  } catch (error) {
    console.error('Error setting password:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to set password'
    }
  }
}

/**
 * Sign in with email and password.
 *
 * The rate limit and the email-verified check run inside the Credentials
 * provider's authorize() (lib/auth/verify-credentials.ts), so they also apply
 * to direct POSTs to /api/auth/callback/credentials. This action only maps
 * the resulting errors for the login form; an unverified account returns code
 * 'EMAIL_NOT_VERIFIED' so the caller can redirect to the verification page.
 */
export async function signInWithCredentials(
  email: string,
  password: string
): Promise<ActionResult> {
  try {
    await signIn('credentials', {
      email,
      password,
      redirect: false,
    })

    return { success: true, data: undefined }
  } catch (error) {
    if (error instanceof CredentialsSignin) {
      if (error.code === CREDENTIALS_ERROR_CODES.emailNotVerified) {
        return {
          success: false,
          error: 'Please verify your email before signing in.',
          code: 'EMAIL_NOT_VERIFIED',
        }
      }
      if (error.code === CREDENTIALS_ERROR_CODES.rateLimited) {
        return { success: false, error: 'Too many attempts. Please try again later.' }
      }
      return { success: false, error: 'Invalid email or password' }
    }

    console.error('Sign in error:', error)

    if (error instanceof AuthError) {
      return {
        success: false,
        error: 'Something went wrong. Please try again.'
      }
    }

    return {
      success: false,
      error: 'Failed to sign in'
    }
  }
}

/**
 * Sign up with email and password.
 * Creates an UNVERIFIED account and emails a 6-digit verification code.
 * The user must verify before they can sign in.
 */
export async function signUpWithCredentials(
  email: string,
  password: string,
  name?: string
): Promise<ActionResult<{ userId: string; needsVerification: true }>> {
  try {
    // Rate limit sign-ups per IP
    const ip = await getClientIp()
    const rate = checkRateLimit(
      `signup:${ip}`,
      RATE_LIMIT_SIGNUP.limit,
      RATE_LIMIT_SIGNUP.windowMs
    )
    if (!rate.allowed) {
      return { success: false, error: 'Too many attempts. Please try again later.' }
    }

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email },
    })

    if (existingUser) {
      return {
        success: false,
        error: 'An account with this email already exists'
      }
    }

    // Validate password strength
    const validation = validatePassword(password)
    if (!validation.isValid) {
      return {
        success: false,
        error: validation.error!,
      }
    }

    // Hash password
    const hashedPassword = await hash(password, 12)

    // Create user (unverified - emailVerified stays null until code is confirmed)
    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        hasSetPassword: true,
        name: name || null,
      },
    })

    // Generate + store a verification code, then email it
    const code = generateSixDigitCode()
    const expires = new Date(
      Date.now() + EMAIL_VERIFICATION_TOKEN_EXPIRY_MINUTES * 60 * 1000
    )

    await prisma.emailVerificationToken.create({
      data: { email, token: code, expires, used: false },
    })

    await sendVerificationEmail({ email, code, userName: user.name || undefined })

    return {
      success: true,
      data: { userId: user.id, needsVerification: true }
    }
  } catch (error) {
    console.error('Sign up error:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to create account'
    }
  }
}
