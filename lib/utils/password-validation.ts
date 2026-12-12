import { MIN_PASSWORD_LENGTH } from '@/lib/constants/app-config'

export type PasswordErrorCode =
  | 'passwordTooShort'
  | 'passwordUppercase'
  | 'passwordLowercase'
  | 'passwordNumber'

export interface PasswordValidationResult {
  isValid: boolean
  /** English message (logs, non-UI callers). */
  error?: string
  /** ActionMessages key for the UI: translate it with `values`. */
  code?: PasswordErrorCode
  values?: { min: number }
}

/**
 * Validate password strength.
 * Rules: minimum length, at least one uppercase, one lowercase, and one number.
 * Returns the first failing rule: an English `error` plus a translatable
 * `code` (ActionMessages key) for the UI.
 *
 * Pure function - safe to import in both Server Actions and Client Components.
 */
export function validatePassword(password: string): PasswordValidationResult {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      isValid: false,
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long`,
      code: 'passwordTooShort',
      values: { min: MIN_PASSWORD_LENGTH },
    }
  }

  if (!/[A-Z]/.test(password)) {
    return {
      isValid: false,
      error: 'Password must contain at least one uppercase letter',
      code: 'passwordUppercase',
    }
  }

  if (!/[a-z]/.test(password)) {
    return {
      isValid: false,
      error: 'Password must contain at least one lowercase letter',
      code: 'passwordLowercase',
    }
  }

  if (!/[0-9]/.test(password)) {
    return {
      isValid: false,
      error: 'Password must contain at least one number',
      code: 'passwordNumber',
    }
  }

  return { isValid: true }
}
