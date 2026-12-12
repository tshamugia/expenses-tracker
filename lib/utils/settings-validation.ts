/**
 * Validation helpers for the user settings stored in NotificationPreference.
 * Pure and client-safe: used by the settings Server Action (to reject bad
 * input) and by the settings UI (to build its options).
 */

import type { Theme } from '@/types/settings-types'

export const THEMES: readonly Theme[] = ['light', 'dark', 'system']

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value)
}

/** Reminder lead time the settings UI offers: on the due day up to two weeks before. */
export const NOTIFY_BEFORE_DAYS_MIN = 0
export const NOTIFY_BEFORE_DAYS_MAX = 14

export const NOTIFY_BEFORE_DAYS_OPTIONS: readonly number[] = Array.from(
  { length: NOTIFY_BEFORE_DAYS_MAX - NOTIFY_BEFORE_DAYS_MIN + 1 },
  (_, i) => NOTIFY_BEFORE_DAYS_MIN + i
)

export function isValidNotifyBeforeDays(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= NOTIFY_BEFORE_DAYS_MIN &&
    value <= NOTIFY_BEFORE_DAYS_MAX
  )
}
