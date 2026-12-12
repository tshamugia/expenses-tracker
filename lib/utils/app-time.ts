/**
 * App clock (issue #32).
 *
 * "Today" and month boundaries (plan month, month totals, salary accrual, the
 * daily cron's "1st of the month") are computed on the server with local-time
 * date math (`new Date(y, m, 1)`, date-fns `startOfMonth`/`endOfMonth`,
 * `getDate()`, …). On a host whose clock is UTC (Railway) that meant entries
 * made in Tbilisi (UTC+4) between 00:00 and 04:00 on the 1st landed in the
 * previous month.
 *
 * Rather than threading a time zone through every date call, the server
 * process clock is switched to the app time zone once at startup
 * (`instrumentation.ts` → `applyAppTimeZone`), so all of that local-time math
 * follows the users' calendar. Node honours `process.env.TZ` changes at
 * runtime, and its bundled ICU knows every IANA zone (no tzdata needed on
 * alpine).
 *
 * Stored data is unchanged: date-only values saved as UTC midnight still fall
 * on the same calendar day in any zone east of UTC, Tbilisi included.
 */

/** Used when APP_TIME_ZONE is unset or invalid — the users are in Georgia. */
export const DEFAULT_APP_TIME_ZONE = 'Asia/Tbilisi'

/** Environment to read APP_TIME_ZONE from (process.env, or a plain object in tests). */
export type AppTimeEnv = Record<string, string | undefined>

/** Whether `timeZone` is an IANA zone name the runtime understands. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** The configured app time zone: APP_TIME_ZONE when valid, else the default. */
export function resolveAppTimeZone(env: AppTimeEnv = process.env): string {
  const configured = env.APP_TIME_ZONE?.trim()
  if (configured) {
    if (isValidTimeZone(configured)) return configured
    console.warn(
      `APP_TIME_ZONE "${configured}" is not a valid IANA time zone; using ${DEFAULT_APP_TIME_ZONE}`
    )
  }
  return DEFAULT_APP_TIME_ZONE
}

/**
 * Switch this process's local clock to the app time zone. Called once at
 * server start; returns the zone applied.
 */
export function applyAppTimeZone(env: AppTimeEnv = process.env): string {
  const timeZone = resolveAppTimeZone(env)
  process.env.TZ = timeZone
  return timeZone
}
