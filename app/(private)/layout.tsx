import { getTranslations } from 'next-intl/server'
import { AppLayout } from '@/components/layout/app-layout'
import { getUserSettings } from '@/lib/actions/settings-actions'
import { FALLBACK_CURRENCY } from '@/components/providers/default-currency-provider'

export async function generateMetadata() {
  const t = await getTranslations('Meta')
  return {
    title: t('privateTitle'),
    description: t('privateDescription'),
  }
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // The user's default currency pre-fills every create form (quick add,
  // expenses, goals, income, debts).
  const settings = await getUserSettings()
  const defaultCurrency =
    settings.success && settings.data ? settings.data.defaultCurrency : FALLBACK_CURRENCY

  // The saved theme is applied on every device the user signs in on.
  const theme = settings.success && settings.data ? settings.data.theme : null

  return (
    <AppLayout defaultCurrency={defaultCurrency} theme={theme}>
      {children}
    </AppLayout>
  )
}
