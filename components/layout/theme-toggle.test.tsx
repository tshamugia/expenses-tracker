import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import en from '@/messages/en.json'
import { updateUserSettings } from '@/lib/actions/settings-actions'
import { ThemeToggle } from './theme-toggle'

const { themeState, setTheme } = vi.hoisted(() => ({
  themeState: { theme: 'light' },
  setTheme: vi.fn(),
}))

vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: themeState.theme, setTheme }),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock('@/lib/actions/settings-actions', () => ({
  updateUserSettings: vi.fn(),
}))

function renderComponent() {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ThemeToggle />
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  setTheme.mockReset()
  vi.mocked(toast.error).mockReset()
  vi.mocked(updateUserSettings).mockReset()
  vi.mocked(updateUserSettings).mockResolvedValue({ success: true } as never)
  themeState.theme = 'light'
})

describe('ThemeToggle', () => {
  it('switches to dark and saves it as the user setting', async () => {
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'Toggle theme' }))

    expect(setTheme).toHaveBeenCalledWith('dark')
    await waitFor(() => expect(updateUserSettings).toHaveBeenCalledWith({ theme: 'dark' }))
  })

  it('switches back to light from dark', async () => {
    themeState.theme = 'dark'
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'Toggle theme' }))

    expect(setTheme).toHaveBeenCalledWith('light')
    await waitFor(() => expect(updateUserSettings).toHaveBeenCalledWith({ theme: 'light' }))
  })

  it('keeps the new theme but tells the user when saving fails', async () => {
    vi.mocked(updateUserSettings).mockResolvedValue({ success: false, error: 'x' })
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'Toggle theme' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't save your theme preference"))
    expect(setTheme).toHaveBeenCalledTimes(1)
  })
})
