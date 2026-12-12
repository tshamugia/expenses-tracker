'use client'

/**
 * Currency Settings Component
 * Allows users to set their default currency preference
 */

import { useState, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { DollarSign, Euro, Coins } from 'lucide-react'
import { updateUserSettings } from '@/lib/actions/settings-actions'
import { toast } from 'sonner'
import type { UserSettings, Currency } from '@/types/settings-types'

interface CurrencySettingsProps {
  settings: UserSettings
}

// Labels live in messages (CurrencySettings.currencies.<code>)
const currencyInfo: Record<Currency, { symbol: string; icon: typeof DollarSign }> = {
  GEL: { symbol: '₾', icon: Coins },
  USD: { symbol: '$', icon: DollarSign },
  EUR: { symbol: '€', icon: Euro },
}

export function CurrencySettings({ settings }: CurrencySettingsProps) {
  const t = useTranslations('CurrencySettings')
  const label = (code: Currency) => t(`currencies.${code}`)
  const [currency, setCurrency] = useState<Currency>(settings.defaultCurrency)
  const [isPending, startTransition] = useTransition()

  const handleCurrencyChange = (newCurrency: Currency) => {
    setCurrency(newCurrency)

    startTransition(async () => {
      const result = await updateUserSettings({
        defaultCurrency: newCurrency,
      })

      if (result.success) {
        toast.success(t('updated'), {
          description: t('updatedDescription', { currency: label(newCurrency) }),
        })
      } else {
        toast.error(t('updateFailed'), {
          description: result.error,
        })
        // Revert on error
        setCurrency(settings.defaultCurrency)
      }
    })
  }

  const CurrentIcon = currencyInfo[currency].icon

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <CurrentIcon className="h-5 w-5 text-primary" />
          <CardTitle>{t('title')}</CardTitle>
        </div>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="currency">{t('label')}</Label>
          <Select
            value={currency}
            onValueChange={handleCurrencyChange}
            disabled={isPending}
          >
            <SelectTrigger id="currency" className="w-full">
              <SelectValue placeholder={t('placeholder')} />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(currencyInfo) as Currency[]).map((key) => {
                const Icon = currencyInfo[key].icon
                return (
                  <SelectItem key={key} value={key}>
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4" />
                      <span>{label(key)}</span>
                    </div>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">
            {t('hint', { currency: label(currency) })}
          </p>
        </div>
      </CardContent>
    </Card>
  )
}
