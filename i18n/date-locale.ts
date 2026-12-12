import type { Locale as DateFnsLocale } from 'date-fns'
import { enUS } from 'date-fns/locale/en-US'
import { ka } from 'date-fns/locale/ka'
import { useLocale } from 'next-intl'
import { defaultLocale, isLocale, type Locale } from './config'

const DATE_FNS_LOCALES: Record<Locale, DateFnsLocale> = {
  en: enUS,
  ka,
}

/**
 * Map an app locale (next-intl `en` / `ka`) to the matching date-fns locale,
 * so month and day names follow the user's language. Unknown values fall
 * back to the default (English).
 */
export function toDateFnsLocale(locale: string | null | undefined): DateFnsLocale {
  return DATE_FNS_LOCALES[isLocale(locale) ? locale : defaultLocale]
}

/**
 * date-fns locale for the active next-intl locale. Works in Client
 * Components and in non-async Server Components; async server code uses
 * `getDateFnsLocale()` from `./date-locale-server`.
 */
export function useDateFnsLocale(): DateFnsLocale {
  return toDateFnsLocale(useLocale())
}
