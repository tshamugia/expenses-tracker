'use client'

import { useEffect, useRef } from 'react'
import { useTheme } from 'next-themes'
import { updateUserSettings } from '@/lib/actions/settings-actions'
import { isTheme } from '@/lib/utils/settings-validation'
import type { Theme } from '@/types/settings-types'

/** next-themes' localStorage key (ThemeProvider uses the default storageKey). */
const LOCAL_THEME_KEY = 'theme'
/** Set once this browser has synced its theme with the saved user setting. */
export const THEME_SYNCED_KEY = 'theme-synced'
/** Column default of NotificationPreference.theme. */
const DEFAULT_THEME: Theme = 'light'

export type ThemeSyncAction =
  | { kind: 'apply'; theme: Theme }
  | { kind: 'adoptLocal'; theme: Theme }

/**
 * Decides what to do with the saved theme in this browser.
 *
 * Normally the saved setting wins. The one exception is the first sync in a
 * browser that already has a theme picked with the header toggle (which used
 * to live only in localStorage) while the saved setting is still the column
 * default: then the local choice is kept and saved, so existing users don't
 * get their theme flipped back to light.
 */
export function resolveThemeSync(input: {
  stored: Theme
  local: string | null
  firstSync: boolean
}): ThemeSyncAction {
  const { stored, local, firstSync } = input
  if (firstSync && stored === DEFAULT_THEME && isTheme(local) && local !== stored) {
    return { kind: 'adoptLocal', theme: local }
  }
  return { kind: 'apply', theme: stored }
}

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeLocal(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Storage unavailable (private mode etc.): nothing to remember
  }
}

/**
 * Applies the theme saved in the user's settings (NotificationPreference.theme)
 * to next-themes, so the preference follows the user to every device and
 * browser instead of living only in this browser's localStorage.
 *
 * It acts once per stored value: later changes the user makes on this device
 * (header toggle, settings page) are saved by those controls and are not
 * overridden by a stale value from the layout.
 */
export function ThemeSync({ theme }: { theme: Theme }) {
  const { setTheme } = useTheme()
  const handled = useRef<Theme | null>(null)

  useEffect(() => {
    if (handled.current === theme) return
    handled.current = theme

    const action = resolveThemeSync({
      stored: theme,
      local: readLocal(LOCAL_THEME_KEY),
      firstSync: readLocal(THEME_SYNCED_KEY) === null,
    })
    writeLocal(THEME_SYNCED_KEY, '1')

    if (action.kind === 'adoptLocal') {
      updateUserSettings({ theme: action.theme }).catch(() => {})
      return
    }
    setTheme(action.theme)
  }, [theme, setTheme])

  return null
}
