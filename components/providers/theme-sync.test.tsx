import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateUserSettings } from '@/lib/actions/settings-actions'
import { resolveThemeSync, ThemeSync, THEME_SYNCED_KEY } from './theme-sync'

const { setTheme } = vi.hoisted(() => ({ setTheme: vi.fn() }))

vi.mock('next-themes', () => ({
  useTheme: () => ({ setTheme }),
}))

vi.mock('@/lib/actions/settings-actions', () => ({
  updateUserSettings: vi.fn(),
}))

beforeEach(() => {
  setTheme.mockReset()
  vi.mocked(updateUserSettings).mockReset()
  vi.mocked(updateUserSettings).mockResolvedValue({ success: true } as never)
  window.localStorage.clear()
})

describe('resolveThemeSync', () => {
  it('applies the saved theme', () => {
    expect(resolveThemeSync({ stored: 'dark', local: 'light', firstSync: false })).toEqual({
      kind: 'apply',
      theme: 'dark',
    })
  })

  it('applies the saved theme on a browser with no local choice', () => {
    expect(resolveThemeSync({ stored: 'light', local: null, firstSync: true })).toEqual({
      kind: 'apply',
      theme: 'light',
    })
  })

  it('keeps a pre-existing local choice on the first sync while the setting is the default', () => {
    expect(resolveThemeSync({ stored: 'light', local: 'dark', firstSync: true })).toEqual({
      kind: 'adoptLocal',
      theme: 'dark',
    })
  })

  it('lets a non-default saved theme win even on the first sync', () => {
    expect(resolveThemeSync({ stored: 'system', local: 'dark', firstSync: true })).toEqual({
      kind: 'apply',
      theme: 'system',
    })
  })

  it('ignores a garbage local value', () => {
    expect(resolveThemeSync({ stored: 'light', local: 'neon', firstSync: true })).toEqual({
      kind: 'apply',
      theme: 'light',
    })
  })
})

describe('ThemeSync', () => {
  it('applies the saved theme and remembers that this browser synced', () => {
    render(<ThemeSync theme="dark" />)

    expect(setTheme).toHaveBeenCalledWith('dark')
    expect(window.localStorage.getItem(THEME_SYNCED_KEY)).toBe('1')
    expect(updateUserSettings).not.toHaveBeenCalled()
  })

  it('saves an existing local choice instead of overriding it on the first sync', () => {
    window.localStorage.setItem('theme', 'dark')

    render(<ThemeSync theme="light" />)

    expect(setTheme).not.toHaveBeenCalled()
    expect(updateUserSettings).toHaveBeenCalledWith({ theme: 'dark' })
  })

  it('lets the saved theme win once this browser has synced', () => {
    window.localStorage.setItem('theme', 'dark')
    window.localStorage.setItem(THEME_SYNCED_KEY, '1')

    render(<ThemeSync theme="light" />)

    expect(setTheme).toHaveBeenCalledWith('light')
    expect(updateUserSettings).not.toHaveBeenCalled()
  })

  it('acts once per saved value, and again when it changes', () => {
    const { rerender } = render(<ThemeSync theme="dark" />)
    rerender(<ThemeSync theme="dark" />)
    expect(setTheme).toHaveBeenCalledTimes(1)

    rerender(<ThemeSync theme="system" />)
    expect(setTheme).toHaveBeenCalledTimes(2)
    expect(setTheme).toHaveBeenLastCalledWith('system')
  })
})
