import { getTranslations } from 'next-intl/server'
import { ImportHistory } from '@/components/import/import-history'
import { StatementUpload } from '@/components/import/statement-upload'
import { getImportHistory } from '@/lib/actions/import-actions'
import { getAuthUserId } from '@/lib/auth/get-session'

// Server Component — upload form + import history (Phase 6A)
export default async function ImportPage() {
  await getAuthUserId() // redirects to /login when unauthenticated
  const [t, history] = await Promise.all([getTranslations('Import'), getImportHistory()])

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <StatementUpload />
      {history.success && history.data ? (
        <ImportHistory batches={history.data} />
      ) : (
        <p className="text-sm text-muted-foreground">{t('loadFailed', { error: history.error ?? '' })}</p>
      )}
    </div>
  )
}
