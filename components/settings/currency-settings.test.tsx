import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'
import ka from '@/messages/ka.json'
import type { UserSettings } from '@/types/settings-types'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/actions/settings-actions', () => ({ updateUserSettings: vi.fn() }))

import { CurrencySettings } from './currency-settings'

const SETTINGS: UserSettings = {
  id: 's-1',
  userId: 'user-1',
  emailEnabled: true,
  pushEnabled: false,
  notifyBeforeDays: 3,
  theme: 'light',
  defaultCurrency: 'GEL',
  subscriptionPlan: 'free',
  subscriptionStatus: 'active',
}

describe('CurrencySettings in Georgian', () => {
  it('renders the card and the selected currency in Georgian', () => {
    render(
      <NextIntlClientProvider locale="ka" messages={ka}>
        <CurrencySettings settings={SETTINGS} />
      </NextIntlClientProvider>
    )
    expect(screen.getByText(ka.CurrencySettings.title)).toBeInTheDocument()
    expect(screen.getByText(ka.CurrencySettings.label)).toBeInTheDocument()
    expect(
      screen.getByText(ka.CurrencySettings.hint.replace('{currency}', ka.CurrencySettings.currencies.GEL))
    ).toBeInTheDocument()
  })
})
