'use server'

/**
 * Server Actions for changing the account email. Thin session-bound wrappers
 * around lib/services/email-change-service.ts: the user always comes from the
 * session.
 */

import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { actionFailure } from '@/i18n/action-messages'
import {
  confirmEmailChange as confirmEmailChangeForUser,
  requestEmailChange as requestEmailChangeForUser,
  type EmailChangeResult,
} from '@/lib/services/email-change-service'

/** Email a confirmation code to the new address. The email is not changed yet. */
export async function requestEmailChange(
  newEmail: string,
  currentPassword?: string
): Promise<EmailChangeResult<{ email: string }>> {
  try {
    const session = await auth()
    const userId = session?.user?.id
    if (!userId) return await actionFailure('unauthorized')
    return await requestEmailChangeForUser(userId, newEmail, currentPassword)
  } catch (error) {
    console.error('Error requesting email change:', error)
    return await actionFailure('emailChangeStartFailed')
  }
}

/** Switch to the new email once the code sent there is confirmed. */
export async function confirmEmailChange(
  code: string
): Promise<EmailChangeResult<{ email: string }>> {
  try {
    const session = await auth()
    const userId = session?.user?.id
    if (!userId) return await actionFailure('unauthorized')
    const result = await confirmEmailChangeForUser(userId, code)
    if (result.success) revalidatePath('/profile')
    return result
  } catch (error) {
    console.error('Error confirming email change:', error)
    return await actionFailure('emailChangeFailed')
  }
}
