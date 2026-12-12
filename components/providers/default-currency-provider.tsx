'use client'

import { createContext, useContext } from 'react'
import type { Currency } from '@/lib/utils/currency-conversion'

/** Fallback when no provider is mounted (tests, public pages). */
export const FALLBACK_CURRENCY: Currency = 'GEL'

const DefaultCurrencyContext = createContext<Currency>(FALLBACK_CURRENCY)

/**
 * Makes the user's default currency (Settings → Currency) available to client
 * forms, so a new expense, goal, income or debt starts in that currency.
 * The value is read on the server in app/(private)/layout.tsx.
 */
export function DefaultCurrencyProvider({
  currency,
  children,
}: {
  currency: Currency
  children: React.ReactNode
}) {
  return (
    <DefaultCurrencyContext.Provider value={currency}>{children}</DefaultCurrencyContext.Provider>
  )
}

/** The user's default currency for pre-filling new records. */
export function useDefaultCurrency(): Currency {
  return useContext(DefaultCurrencyContext)
}
