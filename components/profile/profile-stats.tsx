'use client'

import { DollarSign, Euro, Coins, Receipt, CreditCard, type LucideIcon } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslations } from 'next-intl'
import { formatCurrency } from '@/lib/utils/currency-helpers'
import type { UserStats } from '@/types/user-types'

interface ProfileStatsProps {
  stats: UserStats
}

// Match the amount icon to the user's selected display currency
const CURRENCY_ICONS: Record<UserStats['currency'], LucideIcon> = {
  USD: DollarSign,
  EUR: Euro,
  GEL: Coins,
}

export function ProfileStats({ stats }: ProfileStatsProps) {
  const t = useTranslations('ProfileStats')
  const AmountIcon = CURRENCY_ICONS[stats.currency] ?? Coins

  return (
    <div className="grid gap-4 md:grid-cols-3">
      {/* Total Expenses Count */}
      <Card className="border-primary/20 bg-gradient-to-br from-primary/5 to-primary/10">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">{t('totalExpenses')}</CardTitle>
          <Receipt className="h-4 w-4 text-primary" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">{stats.totalExpenses}</div>
          <p className="text-xs text-muted-foreground">{t('totalExpensesHint')}</p>
        </CardContent>
      </Card>

      {/* Total Amount */}
      <Card className="border-green-500/20 bg-gradient-to-br from-green-500/5 to-green-500/10">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">{t('totalAmount')}</CardTitle>
          <AmountIcon className="h-4 w-4 text-green-500" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">
            {formatCurrency(stats.totalAmount, stats.currency)}
          </div>
          <p className="text-xs text-muted-foreground">{t('totalAmountHint')}</p>
        </CardContent>
      </Card>

      {/* Credit Cards */}
      <Card className="border-blue-500/20 bg-gradient-to-br from-blue-500/5 to-blue-500/10">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">{t('cards')}</CardTitle>
          <CreditCard className="h-4 w-4 text-blue-500" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">{stats.totalCards}</div>
          <p className="text-xs text-muted-foreground">{t('cardsHint')}</p>
        </CardContent>
      </Card>
    </div>
  )
}
