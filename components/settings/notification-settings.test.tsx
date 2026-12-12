import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import { updateUserSettings } from '@/lib/actions/settings-actions'
import type { UserSettings } from '@/types/settings-types'
import { NotificationSettings } from './notification-settings'

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock('@/lib/actions/settings-actions', () => ({
  updateUserSettings: vi.fn(),
}))

vi.mock('@/lib/actions/push-actions', () => ({
  subscribeToPush: vi.fn(),
  unsubscribeFromPush: vi.fn(),
}))

const SETTINGS: UserSettings = {
  id: 's1',
  userId: 'user-1',
  emailEnabled: true,
  pushEnabled: false,
  notifyBeforeDays: 3,
  theme: 'light',
  defaultCurrency: 'GEL',
  subscriptionPlan: 'free',
  subscriptionStatus: 'active',
}

function renderComponent(settings: Partial<UserSettings> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <NotificationSettings settings={{ ...SETTINGS, ...settings }} />
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  vi.mocked(updateUserSettings).mockReset()
  refresh.mockReset()
})

describe('NotificationSettings: reminder lead time', () => {
  it('shows the saved lead time and offers 0..14 days', () => {
    renderComponent({ notifyBeforeDays: 3 })

    const select = screen.getByLabelText('Remind me') as HTMLSelectElement
    expect(select.value).toBe('3')
    expect(Array.from(select.options).map((o) => o.value)).toEqual(
      Array.from({ length: 15 }, (_, i) => String(i))
    )
    expect(screen.getByRole('option', { name: 'On the due day' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '1 day before' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '14 days before' })).toBeInTheDocument()
  })

  it('saves a new lead time', async () => {
    vi.mocked(updateUserSettings).mockResolvedValue({
      success: true,
      data: { ...SETTINGS, notifyBeforeDays: 7 },
    })
    const user = userEvent.setup()
    renderComponent()

    await user.selectOptions(screen.getByLabelText('Remind me'), '7')

    await waitFor(() => expect(updateUserSettings).toHaveBeenCalledWith({ notifyBeforeDays: 7 }))
    expect((screen.getByLabelText('Remind me') as HTMLSelectElement).value).toBe('7')
    expect(refresh).toHaveBeenCalled()
  })

  it('reverts the selection when saving fails', async () => {
    vi.mocked(updateUserSettings).mockResolvedValue({ success: false, error: 'nope' })
    const user = userEvent.setup()
    renderComponent({ notifyBeforeDays: 3 })

    await user.selectOptions(screen.getByLabelText('Remind me'), '10')

    await waitFor(() =>
      expect((screen.getByLabelText('Remind me') as HTMLSelectElement).value).toBe('3')
    )
  })

  it('keeps a stored value outside the offered range selectable', () => {
    renderComponent({ notifyBeforeDays: 21 })

    expect((screen.getByLabelText('Remind me') as HTMLSelectElement).value).toBe('21')
  })

  it('has no SMS toggle', () => {
    renderComponent()

    expect(screen.queryByText(/sms/i)).not.toBeInTheDocument()
  })
})
