import { compare } from 'bcryptjs'
import { CredentialsSignin } from 'next-auth'
import prisma from '@/lib/db/prisma'
import { RATE_LIMIT_LOGIN } from '@/lib/constants/app-config'
import { checkRateLimit } from '@/lib/utils/rate-limit'
import { clientIpFromHeaders, normalizeEmailKey } from '@/lib/utils/rate-limit-keys'

/**
 * Credential sign-in, enforced inside the Auth.js Credentials provider's
 * `authorize()` so that every path to /api/auth/callback/credentials (the
 * login form's Server Action or a direct POST) goes through the same checks.
 * Kept out of auth-actions.ts to avoid a circular dependency with auth.ts.
 */

export type CredentialsUser = { id: string; email: string; name: string | null; image: string | null }

/** Error codes surfaced to the login action (and in the Auth.js error URL). */
export const CREDENTIALS_ERROR_CODES = {
  emailNotVerified: 'email_not_verified',
  rateLimited: 'rate_limited',
} as const

/** Correct password, but the email address has not been verified yet. */
export class EmailNotVerifiedError extends CredentialsSignin {
  code = CREDENTIALS_ERROR_CODES.emailNotVerified
}

/** Too many sign-in attempts for this client + account. */
export class LoginRateLimitedError extends CredentialsSignin {
  code = CREDENTIALS_ERROR_CODES.rateLimited
}

/** Rate-limit key for sign-in attempts: client address + normalised email. */
export function loginRateLimitKey(ip: string, email: string): string {
  return `login:${ip}:${normalizeEmailKey(email)}`
}

/**
 * Verify an email + password pair. Returns the user on success and null for
 * unknown accounts / wrong passwords (indistinguishable to the caller).
 */
export async function verifyCredentials(
  email: string,
  password: string
): Promise<(CredentialsUser & { emailVerified: Date | null }) | null> {
  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        name: true,
        image: true,
        password: true,
        emailVerified: true,
      },
    })

    if (!user || !user.password) {
      return null
    }

    const isValidPassword = await compare(password, user.password)

    if (!isValidPassword) {
      return null
    }

    // Return user without password
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      emailVerified: user.emailVerified,
    }
  } catch (error) {
    console.error('Error verifying credentials:', error)
    return null
  }
}

/**
 * Body of the Credentials provider's `authorize()`.
 *
 * 1. Rate limit by client address + normalised email. Every attempt counts and
 *    nothing resets the window on success, so a valid login can't be used to
 *    restore the budget for guesses.
 * 2. Verify the password.
 * 3. Refuse unverified accounts (only revealed once the password is correct).
 */
export async function authorizeCredentials(
  credentials: Partial<Record<string, unknown>> | undefined,
  request?: Request
): Promise<CredentialsUser | null> {
  const email = typeof credentials?.email === 'string' ? credentials.email : ''
  const password = typeof credentials?.password === 'string' ? credentials.password : ''
  if (!email || !password) {
    return null
  }

  const ip = request ? clientIpFromHeaders(request.headers) : 'unknown'
  const rate = checkRateLimit(loginRateLimitKey(ip, email), RATE_LIMIT_LOGIN.limit, RATE_LIMIT_LOGIN.windowMs)
  if (!rate.allowed) {
    throw new LoginRateLimitedError()
  }

  const user = await verifyCredentials(email, password)
  if (!user) {
    return null
  }

  if (!user.emailVerified) {
    throw new EmailNotVerifiedError()
  }

  return { id: user.id, email: user.email, name: user.name, image: user.image }
}
