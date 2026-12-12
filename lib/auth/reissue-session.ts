import { signIn } from '@/auth'

/**
 * After a password change the old session token is no longer accepted (see
 * the jwt callback in auth.ts). Sign the current device in again with the
 * new password so only the other devices are signed out.
 *
 * Best effort: if this fails the user simply signs in again.
 */
export async function reissueSessionAfterPasswordChange(
  email: string,
  newPassword: string
): Promise<void> {
  try {
    await signIn('credentials', { email, password: newPassword, redirect: false })
  } catch (error) {
    console.error('Could not refresh the session after a password change:', error)
  }
}
