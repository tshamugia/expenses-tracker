'use client'

import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useTranslations } from 'next-intl'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { updateUserSettings } from '@/lib/actions/settings-actions'

const emptySubscribe = () => () => {}

export function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const t = useTranslations('ThemeToggle')
  // Avoid hydration mismatch: false on the server, true after hydration
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )

  if (!mounted) {
    return (
      <Button variant="ghost" size="icon" disabled>
        <Sun className="h-5 w-5" />
        <span className="sr-only">{t('toggle')}</span>
      </Button>
    )
  }

  const isDark = theme === 'dark'

  const handleToggle = async () => {
    const next = isDark ? 'light' : 'dark'
    setTheme(next)
    // Save it as the user's preference so it applies on their other devices too
    try {
      const result = await updateUserSettings({ theme: next })
      if (!result.success) toast.error(t('saveFailed'))
    } catch {
      toast.error(t('saveFailed'))
    }
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={handleToggle}
      className="relative"
    >
      <Sun className="h-5 w-5 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
      <Moon className="absolute h-5 w-5 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
      <span className="sr-only">{t('toggle')}</span>
    </Button>
  )
}
