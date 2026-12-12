'use client'

/**
 * Claude activity (Settings): the audit log of every write an MCP client
 * (Claude) attempted — which tool, through which token / connected app, a
 * short summary of the input, the outcome and when. Paginated through a
 * session-scoped Server Action; the first page is rendered by the server.
 */

import { useState, useTransition } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Activity, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { listClaudeActivity } from '@/lib/actions/mcp-activity-actions'
import type { ActivityItem, ActivityPage } from '@/types/mcp-types'

interface ClaudeActivitySettingsProps {
  /** First page from the server; null when it could not be loaded. */
  initial: ActivityPage | null
}

const RESULT_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  SUCCESS: 'secondary',
  PENDING_CONFIRMATION: 'outline',
  REJECTED: 'destructive',
  ERROR: 'destructive',
}

const KNOWN_RESULTS = new Set(['SUCCESS', 'REJECTED', 'PENDING_CONFIRMATION', 'ERROR'])

/** Up to four top-level "key: value" pairs of the stored input summary. */
export function summarizePayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return ''
  const parts: string[] = []
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (value === null || value === undefined || typeof value === 'object') continue
    const text = String(value)
    parts.push(`${key}: ${text.length > 40 ? `${text.slice(0, 40)}…` : text}`)
    if (parts.length === 4) break
  }
  return parts.join(' · ')
}

export function ClaudeActivitySettings({ initial }: ClaudeActivitySettingsProps) {
  const t = useTranslations('ClaudeActivity')
  const locale = useLocale()
  const [data, setData] = useState<ActivityPage | null>(initial)
  const [error, setError] = useState<string | null>(initial ? null : t('loadError'))
  const [isPending, startTransition] = useTransition()

  const goTo = (page: number) => {
    startTransition(async () => {
      const result = await listClaudeActivity(page)
      if (result.success) {
        setData(result.data)
        setError(null)
      } else {
        setError(t('loadError'))
      }
    })
  }

  const formatWhen = (d: Date | string) =>
    new Date(d).toLocaleString(locale === 'ka' ? 'ka-GE' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })

  const items = data?.items ?? []
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <Card id="claude-activity">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Activity className="h-5 w-5" />
          {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="text-sm text-destructive">{error}</p>}

        {!error && items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <ul className="divide-y rounded-md border" data-testid="claude-activity">
            {items.map((item: ActivityItem) => {
              const summary = summarizePayload(item.payload)
              const resultKey = KNOWN_RESULTS.has(item.result) ? item.result : 'ERROR'
              return (
                <li key={item.id} className="flex flex-wrap items-start gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono text-sm font-medium">{item.action}</code>
                      <Badge variant={RESULT_VARIANT[resultKey]}>{t(`result.${resultKey}`)}</Badge>
                    </div>
                    {summary && <p className="break-words text-xs text-muted-foreground">{summary}</p>}
                    {item.message && <p className="break-words text-xs text-destructive">{item.message}</p>}
                    <p className="text-xs text-muted-foreground">
                      {item.actor === 'USER' ? t('byYou') : t('byClient', { client: item.clientName ?? 'Claude' })}
                      {` · ${formatWhen(item.createdAt)}`}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending || data.page <= 1}
              onClick={() => goTo(data.page - 1)}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              {t('newer')}
            </Button>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {isPending && <Loader2 className="h-3 w-3 animate-spin" />}
              {t('pageOf', { page: data.page, total: totalPages })}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending || !data.hasMore}
              onClick={() => goTo(data.page + 1)}
            >
              {t('older')}
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
