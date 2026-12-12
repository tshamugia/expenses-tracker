import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DefaultCurrencyProvider, useDefaultCurrency } from './default-currency-provider'

describe('useDefaultCurrency', () => {
  it('falls back to GEL without a provider', () => {
    const { result } = renderHook(() => useDefaultCurrency())
    expect(result.current).toBe('GEL')
  })

  it("returns the provider's currency", () => {
    const { result } = renderHook(() => useDefaultCurrency(), {
      wrapper: ({ children }) => (
        <DefaultCurrencyProvider currency="EUR">{children}</DefaultCurrencyProvider>
      ),
    })
    expect(result.current).toBe('EUR')
  })
})
