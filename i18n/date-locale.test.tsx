import { renderHook } from '@testing-library/react'
import { format } from 'date-fns'
import { enUS } from 'date-fns/locale/en-US'
import { ka } from 'date-fns/locale/ka'
import { NextIntlClientProvider } from 'next-intl'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { toDateFnsLocale, useDateFnsLocale } from './date-locale'

const getLocale = vi.hoisted(() => vi.fn())
vi.mock('next-intl/server', () => ({ getLocale }))

const JAN_15 = new Date(2026, 0, 15)

describe('toDateFnsLocale', () => {
  it('maps en to the English date-fns locale', () => {
    expect(toDateFnsLocale('en')).toBe(enUS)
    expect(format(JAN_15, 'MMM yyyy', { locale: toDateFnsLocale('en') })).toBe('Jan 2026')
  })

  it('maps ka to the Georgian date-fns locale', () => {
    expect(toDateFnsLocale('ka')).toBe(ka)
    expect(format(JAN_15, 'MMM yyyy', { locale: toDateFnsLocale('ka') })).toBe('იან 2026')
    expect(format(JAN_15, 'LLLL', { locale: toDateFnsLocale('ka') })).toBe('იანვარი')
  })

  it('falls back to English for unknown or missing locales', () => {
    expect(toDateFnsLocale('ru')).toBe(enUS)
    expect(toDateFnsLocale('')).toBe(enUS)
    expect(toDateFnsLocale(null)).toBe(enUS)
    expect(toDateFnsLocale(undefined)).toBe(enUS)
  })
})

describe('useDateFnsLocale', () => {
  function wrapper(locale: string) {
    return function IntlWrapper({ children }: { children: ReactNode }) {
      return (
        <NextIntlClientProvider locale={locale} messages={{}}>
          {children}
        </NextIntlClientProvider>
      )
    }
  }

  it('follows the active next-intl locale', () => {
    expect(renderHook(() => useDateFnsLocale(), { wrapper: wrapper('ka') }).result.current).toBe(ka)
    expect(renderHook(() => useDateFnsLocale(), { wrapper: wrapper('en') }).result.current).toBe(enUS)
  })
})

describe('getDateFnsLocale', () => {
  it('uses the request locale on the server', async () => {
    const { getDateFnsLocale } = await import('./date-locale-server')
    getLocale.mockResolvedValueOnce('ka')
    expect(await getDateFnsLocale()).toBe(ka)
  })

  it('falls back to English outside a request', async () => {
    const { getDateFnsLocale } = await import('./date-locale-server')
    getLocale.mockRejectedValueOnce(new Error('no request scope'))
    expect(await getDateFnsLocale()).toBe(enUS)
  })
})
