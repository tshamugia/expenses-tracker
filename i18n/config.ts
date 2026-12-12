export const locales = ['en', 'ka'] as const

export type Locale = (typeof locales)[number]

export const defaultLocale: Locale = 'en'

/** Cookie that stores the user's language preference (no locale in the URL). */
export const LOCALE_COOKIE = 'locale'

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value)
}

const INTL_LOCALES: Record<Locale, string> = { en: 'en-US', ka: 'ka-GE' }

/** BCP 47 tag for Intl formatters (numbers, dates) for an app locale. */
export function toIntlLocale(locale: string | null | undefined): string {
  return INTL_LOCALES[isLocale(locale) ? locale : defaultLocale]
}
