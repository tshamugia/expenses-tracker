import type { Locale as DateFnsLocale } from 'date-fns'
import { toDateFnsLocale } from './date-locale'
import { resolveLocale } from './server-translator'

/**
 * date-fns locale for the current request, for async Server Components,
 * Server Actions and services. Falls back to English outside a request.
 */
export async function getDateFnsLocale(): Promise<DateFnsLocale> {
  return toDateFnsLocale(await resolveLocale())
}
