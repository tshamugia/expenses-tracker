/**
 * Email change with verification of the new address.
 *
 * 1. requestEmailChange: (re-checks the current password when the account has
 *    one) stores a code for the new address and emails it there.
 * 2. confirmEmailChange: only when that code comes back is the account's email
 *    switched. Until then the old address stays in place.
 *
 * Codes live in EmailVerificationToken with `userId` set (sign-up codes have
 * no userId) and are stored salted + hashed. userId-first: the session-bound
 * wrappers are in lib/actions/email-change-actions.ts. Error messages are
 * translated into the request locale (the service only runs behind them).
 */

import { compare } from 'bcryptjs'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/db/prisma'
import { sendVerificationEmail } from '@/lib/services/email'
import { checkRateLimit } from '@/lib/utils/rate-limit'
import { generateSixDigitCode, hashCodeWithSalt, verifySaltedCode } from '@/lib/utils/token'
import { actionFailure } from '@/i18n/action-messages'
import {
  EMAIL_CHANGE_CODE_MAX_ATTEMPTS,
  EMAIL_VERIFICATION_TOKEN_EXPIRY_MINUTES,
  RATE_LIMIT_EMAIL_CHANGE,
} from '@/lib/constants/app-config'

export type EmailChangeResult<T = void> =
  | { success: true; data: T }
  | { success: false; error: string }

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

async function isEmailTaken(email: string, exceptUserId: string): Promise<boolean> {
  const other = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, NOT: { id: exceptUserId } },
    select: { id: true },
  })
  return other !== null
}

/** Cancel every pending (unused) email-change code of this user. */
async function cancelPendingChanges(userId: string): Promise<void> {
  await prisma.emailVerificationToken.updateMany({
    where: { userId, used: false },
    data: { used: true },
  })
}

/**
 * Start an email change: email a code to the new address. The account's email
 * does not change yet.
 */
export async function requestEmailChange(
  userId: string,
  rawNewEmail: string,
  currentPassword?: string
): Promise<EmailChangeResult<{ email: string }>> {
  const newEmail = rawNewEmail.trim()
  if (!EMAIL_PATTERN.test(newEmail)) {
    return await actionFailure('invalidEmail')
  }

  const rate = checkRateLimit(
    `email-change:${userId}`,
    RATE_LIMIT_EMAIL_CHANGE.limit,
    RATE_LIMIT_EMAIL_CHANGE.windowMs
  )
  if (!rate.allowed) return await actionFailure('tooManyAttempts')

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, name: true, password: true },
  })
  if (!user) return await actionFailure('unauthorized')

  // Accounts with a password confirm it, as for a password change.
  if (user.password) {
    if (!currentPassword || !(await compare(currentPassword, user.password))) {
      return await actionFailure('wrongCurrentPassword')
    }
  }

  if (newEmail.toLowerCase() === user.email.toLowerCase()) {
    return await actionFailure('sameEmail')
  }
  if (await isEmailTaken(newEmail, userId)) {
    return await actionFailure('emailInUse')
  }

  await cancelPendingChanges(userId)

  const code = generateSixDigitCode()
  await prisma.emailVerificationToken.create({
    data: {
      email: newEmail,
      token: hashCodeWithSalt(code),
      expires: new Date(Date.now() + EMAIL_VERIFICATION_TOKEN_EXPIRY_MINUTES * 60 * 1000),
      used: false,
      userId,
    },
  })

  const sent = await sendVerificationEmail({
    email: newEmail,
    code,
    userName: user.name || undefined,
    purpose: 'email-change',
  })
  if (!sent.success) {
    await cancelPendingChanges(userId)
    return await actionFailure('codeSendFailed')
  }

  return { success: true, data: { email: newEmail } }
}

/**
 * Finish an email change with the code sent to the new address. Switches the
 * account's email (and marks it verified) only when the code matches.
 */
export async function confirmEmailChange(
  userId: string,
  code: string
): Promise<EmailChangeResult<{ email: string }>> {
  // Wrong-code budget per pending change; once spent the change is cancelled.
  const rate = checkRateLimit(
    `email-change-code:${userId}`,
    EMAIL_CHANGE_CODE_MAX_ATTEMPTS,
    EMAIL_VERIFICATION_TOKEN_EXPIRY_MINUTES * 60 * 1000
  )
  if (!rate.allowed) {
    await cancelPendingChanges(userId)
    return await actionFailure('tooManyAttempts')
  }

  const pending = await prisma.emailVerificationToken.findMany({
    where: { userId, used: false, expires: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  })
  const match = pending.find((t) => verifySaltedCode(code, t.token))
  if (!match) return await actionFailure('invalidCode')

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  })
  if (!user) return await actionFailure('unauthorized')

  if (await isEmailTaken(match.email, userId)) {
    await cancelPendingChanges(userId)
    return await actionFailure('emailInUse')
  }

  try {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { email: match.email, emailVerified: new Date() },
      }),
      prisma.emailVerificationToken.updateMany({
        where: { userId, used: false },
        data: { used: true },
      }),
      // Reset codes sent to the old address must not work any more.
      prisma.passwordResetToken.updateMany({
        where: { email: user.email, used: false },
        data: { used: true },
      }),
    ])
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return await actionFailure('emailInUse')
    }
    throw error
  }

  return { success: true, data: { email: match.email } }
}
