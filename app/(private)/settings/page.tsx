import { Suspense } from 'react'
import { getTranslations } from 'next-intl/server'
import { Settings } from 'lucide-react'
import { NotificationSettings } from '@/components/settings/notification-settings'
import { ThemeSettings } from '@/components/settings/theme-settings'
import { CurrencySettings } from '@/components/settings/currency-settings'
import { LanguageSettings } from '@/components/settings/language-settings'
import { SubscriptionPlans } from '@/components/settings/subscription-plans'
import { McpTokensSettings } from '@/components/settings/mcp-tokens-settings'
import { ClaudeActivitySettings } from '@/components/settings/claude-activity-settings'
import { getUserSettings, getSubscriptionPlans } from '@/lib/actions/settings-actions'
import { listMcpTokens } from '@/lib/actions/mcp-token-actions'
import { listConnectedApps } from '@/lib/actions/mcp-oauth-actions'
import { listClaudeActivity, listPendingClaudeActions } from '@/lib/actions/mcp-activity-actions'
import { resolveMcpResourceUrl } from '@/lib/services/mcp-oauth'
import { isBillingEnabled } from '@/lib/utils/billing'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

export async function generateMetadata() {
  const t = await getTranslations('SettingsPage')
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
  }
}

export const dynamic = 'force-dynamic'

async function SettingsContent() {
  // Plans are hidden until real billing exists (BILLING_ENABLED, default off).
  const billingEnabled = isBillingEnabled()
  const [settingsResult, plansResult, tokensResult, appsResult, activityResult, pendingResult] = await Promise.all([
    getUserSettings(),
    billingEnabled ? getSubscriptionPlans() : null,
    listMcpTokens(),
    listConnectedApps(),
    listClaudeActivity(1),
    listPendingClaudeActions(),
  ])

  if (!settingsResult.success) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Card className="border-destructive">
          <CardContent className="pt-6">
            <p className="text-destructive">{settingsResult.error}</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (plansResult && !plansResult.success) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Card className="border-destructive">
          <CardContent className="pt-6">
            <p className="text-destructive">{plansResult.error}</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <>
      {/* Notifications & Theme Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        <NotificationSettings settings={settingsResult.data} />
        <ThemeSettings settings={settingsResult.data} />
      </div>

      {/* Currency & Language Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        <CurrencySettings settings={settingsResult.data} />
        <LanguageSettings />
      </div>

      {/* MCP access: Claude.ai connections + personal access tokens */}
      <McpTokensSettings
        tokens={tokensResult.success ? tokensResult.data : []}
        connectedApps={appsResult.success ? appsResult.data : []}
        mcpUrl={resolveMcpResourceUrl()}
      />

      {/* Claude activity: proposals awaiting confirmation + audit log of MCP writes */}
      <ClaudeActivitySettings
        initial={activityResult.success ? activityResult.data : null}
        pending={pendingResult.success ? pendingResult.data : []}
      />

      {/* Subscription Plans (only when billing is enabled) */}
      {plansResult?.success && (
        <SubscriptionPlans
          settings={settingsResult.data}
          plans={plansResult.data}
        />
      )}
    </>
  )
}

function SettingsSkeleton() {
  return (
    <>
      {/* Notifications & Theme Skeleton */}
      <div className="grid gap-6 lg:grid-cols-2">
        {[1, 2].map((i) => (
          <Card key={i}>
            <CardContent className="pt-6 space-y-4">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-4 w-64" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-20 w-full" />
            </CardContent>
          </Card>
        ))}
      </div>

    </>
  )
}

export default async function SettingsPage() {
  const t = await getTranslations('SettingsPage')
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="flex items-center gap-3 pb-2">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 sm:h-12 sm:w-12">
          <Settings className="h-5 w-5 text-primary sm:h-6 sm:w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('title')}</h1>
          <p className="text-muted-foreground">{t('subtitle')}</p>
        </div>
      </div>

      {/* Content */}
      <Suspense fallback={<SettingsSkeleton />}>
        <SettingsContent />
      </Suspense>
    </div>
  )
}
