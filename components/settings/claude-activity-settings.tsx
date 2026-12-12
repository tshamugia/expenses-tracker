'use client'

/**
 * Claude activity (Settings): proposals waiting for the user's confirmation
 * (PendingAction — confirm / reject) and the audit log of every write an MCP
 * client (Claude) attempted — which tool, through which token / connected
 * app, a short summary of the input, the outcome and when. Paginated through a
 * session-scoped Server Action; the first page is rendered by the server.
 */

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Activity, Check, ChevronLeft, ChevronRight, Hourglass, Loader2, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  confirmPendingClaudeAction,
  listClaudeActivity,
  rejectPendingClaudeAction,
} from '@/lib/actions/mcp-activity-actions'
import type { ActivityItem, ActivityPage, PendingActionItem } from '@/types/mcp-types'

interface ClaudeActivitySettingsProps {
  /** First page from the server; null when it could not be loaded. */
  initial: ActivityPage | null
  /** Claude's proposals waiting for confirmation. */
  pending?: PendingActionItem[]
}

const PENDING_KINDS = new Set(['add_transaction', 'contribute_to_goal', 'apply_prepayment'])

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

export function ClaudeActivitySettings({ initial, pending = [] }: ClaudeActivitySettingsProps) {
  const t = useTranslations('ClaudeActivity')
  const locale = useLocale()
  const router = useRouter()
  const [data, setData] = useState<ActivityPage | null>(initial)
  const [error, setError] = useState<string | null>(initial ? null : t('loadError'))
  const [isPending, startTransition] = useTransition()
  const [proposals, setProposals] = useState<PendingActionItem[]>(pending)
  const [deciding, setDeciding] = useState<string | null>(null)

  const intlLocale = locale === 'ka' ? 'ka-GE' : 'en-GB'

  const formatAmount = (amount: unknown, currency: string | null) => {
    if (typeof amount !== 'number') return ''
    try {
      return currency
        ? new Intl.NumberFormat(intlLocale, { style: 'currency', currency }).format(amount)
        : new Intl.NumberFormat(intlLocale).format(amount)
    } catch {
      return `${amount} ${currency ?? ''}`.trim()
    }
  }

  const describe = (p: PendingActionItem) => {
    const payload = (p.payload && typeof p.payload === 'object' ? p.payload : {}) as Record<string, unknown>
    const amount = formatAmount(payload.amount, p.currency)
    const title = PENDING_KINDS.has(p.action)
      ? t(`pendingAction.${p.action as 'add_transaction'}`, { amount })
      : t('pendingAction.other', { action: p.action })
    const details: string[] = []
    if (p.subject) details.push(p.subject)
    if (p.action === 'apply_prepayment' && (payload.type === 'lump_sum' || payload.type === 'extra_monthly')) {
      details.push(t(`prepaymentType.${payload.type}`))
    }
    if (typeof payload.description === 'string' && payload.description) details.push(payload.description)
    if (typeof payload.date === 'string') details.push(new Date(payload.date).toLocaleDateString(intlLocale))
    return { title, details: details.join(' · ') }
  }

  const refreshLog = async () => {
    const result = await listClaudeActivity(1)
    if (result.success) {
      setData(result.data)
      setError(null)
    }
  }

  const decide = async (id: string, kind: 'confirm' | 'reject') => {
    setDeciding(id)
    try {
      const result = kind === 'confirm' ? await confirmPendingClaudeAction(id) : await rejectPendingClaudeAction(id)
      if (result.success) {
        toast.success(kind === 'confirm' ? t('confirmed') : t('rejected'))
      } else {
        toast.error(t('decisionFailed', { error: result.error }))
      }
      // Decided, failed, expired or taken elsewhere: either way it is no longer open.
      setProposals((prev) => prev.filter((p) => p.id !== id))
      await refreshLog()
      router.refresh()
    } finally {
      setDeciding(null)
    }
  }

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
    new Date(d).toLocaleString(intlLocale, { dateStyle: 'medium', timeStyle: 'short' })
  const formatTime = (d: Date | string) => new Date(d).toLocaleTimeString(intlLocale, { timeStyle: 'short' })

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
        {proposals.length > 0 && (
          <section className="space-y-2" aria-labelledby="claude-pending-title" data-testid="claude-pending">
            <h3 id="claude-pending-title" className="flex items-center gap-2 text-sm font-semibold">
              <Hourglass className="h-4 w-4" />
              {t('pendingTitle')}
            </h3>
            <p className="text-xs text-muted-foreground">{t('pendingHint')}</p>
            <ul className="space-y-2">
              {proposals.map((p) => {
                const { title, details } = describe(p)
                const busy = deciding === p.id
                return (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-medium">{title}</p>
                      {details && <p className="break-words text-xs text-muted-foreground">{details}</p>}
                      <p className="text-xs text-muted-foreground">
                        {t('proposedBy', { client: p.clientName ?? 'Claude' })}
                        {` · ${t('expiresAt', { time: formatTime(p.expiresAt) })}`}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={deciding !== null}
                        onClick={() => decide(p.id, 'confirm')}
                        aria-label={`${t('confirm')}: ${title}`}
                      >
                        {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Check className="mr-1 h-4 w-4" />}
                        {t('confirm')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={deciding !== null}
                        onClick={() => decide(p.id, 'reject')}
                        aria-label={`${t('reject')}: ${title}`}
                      >
                        <X className="mr-1 h-4 w-4" />
                        {t('reject')}
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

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
