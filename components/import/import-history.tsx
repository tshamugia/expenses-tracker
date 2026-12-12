'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { format } from 'date-fns'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { ImportBatchListItem } from '@/types/import-types'
import { UndoImportButton } from './undo-import-button'

export function ImportHistory({ batches }: { batches: ImportBatchListItem[] }) {
  const t = useTranslations('Import')

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('history.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {batches.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('history.empty')}</p>
        ) : (
          <ul className="divide-y">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{b.fileName}</span>
                    <Badge variant={b.status === 'REVIEW_NEEDED' ? 'default' : 'secondary'}>
                      {t(`status.${b.status}`)}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {format(new Date(b.createdAt), 'dd.MM.yyyy HH:mm')} · {t('history.rows', { count: b.totalRows })} ·{' '}
                    {t('history.imported', { count: b.importedRows })}
                    {b.pendingRows > 0 && <> · {t('history.pending', { count: b.pendingRows })}</>}
                    {b.duplicateRows > 0 && <> · {t('history.duplicates', { count: b.duplicateRows })}</>}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button asChild size="sm" variant={b.pendingRows > 0 ? 'default' : 'ghost'}>
                    <Link href={`/import/${b.id}`}>
                      {b.pendingRows > 0 ? t('history.review') : t('history.open')}
                    </Link>
                  </Button>
                  <UndoImportButton batchId={b.id} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
