'use client'

/** /import/[id] — one batch: summary, review queue and the rows already processed. */

import { useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { reviewImportRow } from '@/lib/actions/import-actions'
import type { ImportBatchDetail, ReviewRowInput } from '@/types/import-types'
import { formatDay, formatSignedAmount } from './format'
import { ReviewRow } from './review-row'
import { UndoImportButton } from './undo-import-button'

const DONE_MESSAGE = { confirm: 'confirmed', ignore: 'ignored', link: 'linked' } as const

export function ImportReviewClient({ batch }: { batch: ImportBatchDetail }) {
  const t = useTranslations('Import')
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const queue = batch.rows.filter((r) => r.status === 'NEEDS_REVIEW')
  const processed = batch.rows.filter((r) => r.status !== 'NEEDS_REVIEW')

  const handleReview = (rowId: string, input: ReviewRowInput) => {
    startTransition(async () => {
      const result = await reviewImportRow(rowId, input)
      if (result.success) {
        toast.success(t(`review.${DONE_MESSAGE[input.action]}`))
      } else {
        toast.error(t('review.failed'), { description: result.error })
      }
      router.refresh()
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Button asChild variant="ghost" size="sm" className="-ml-3 gap-1">
            <Link href="/import">
              <ArrowLeft className="h-4 w-4" />
              {t('review.back')}
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{batch.fileName}</h1>
            <Badge variant={batch.status === 'REVIEW_NEEDED' ? 'default' : 'secondary'}>
              {t(`status.${batch.status}`)}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {t('summary', {
              total: batch.totalRows,
              review: queue.length,
              duplicates: batch.duplicateRows,
              skipped: batch.skippedRows,
            })}
          </p>
        </div>
        <UndoImportButton batchId={batch.id} size="default" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('review.queueTitle', { count: queue.length })}</CardTitle>
        </CardHeader>
        <CardContent>
          {queue.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('review.queueEmpty')}</p>
          ) : (
            <ul className="space-y-3">
              {queue.map((row) => (
                <ReviewRow
                  key={row.id}
                  row={row}
                  categories={batch.categories}
                  incomeSources={batch.incomeSources}
                  disabled={isPending}
                  onReview={handleReview}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {processed.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('review.processedTitle', { count: processed.length })}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {processed.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate">{row.description}</p>
                    <p className="text-xs text-muted-foreground">{formatDay(row.date)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span>{formatSignedAmount(row.amount, row.currency)}</span>
                    <Badge variant="outline">{t(`rowStatus.${row.status}`)}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
