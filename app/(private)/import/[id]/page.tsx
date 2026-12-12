import { getTranslations } from 'next-intl/server'
import { ImportReviewClient } from '@/components/import/import-review-client'
import { getImportBatch } from '@/lib/actions/import-actions'
import { getAuthUserId } from '@/lib/auth/get-session'

// Server Component — one import batch with its review queue (Phase 6A)
export default async function ImportBatchPage({ params }: { params: Promise<{ id: string }> }) {
  await getAuthUserId() // redirects to /login when unauthenticated
  const { id } = await params
  const result = await getImportBatch(id)

  if (!result.success || !result.data) {
    const t = await getTranslations('Import')
    return (
      <div className="py-24 text-center text-muted-foreground">
        {t('loadFailed', { error: result.error ?? '' })}
      </div>
    )
  }

  return <ImportReviewClient batch={result.data} />
}
