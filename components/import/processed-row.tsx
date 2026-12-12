'use client'

/**
 * A row that already left the review queue. An imported expense in the
 * ledger can be re-categorised here; the correction is remembered as a rule
 * (pre-filled with the rule that filed it, so that rule is re-pointed).
 */

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { deriveRule } from '@/lib/services/statement-import/categorizer'
import type { ImportRowItem, RecategorizeRowInput } from '@/types/import-types'
import { formatDay, formatSignedAmount } from './format'
import { NativeSelect } from './native-select'

export interface ProcessedRowProps {
  row: ImportRowItem
  categories: { id: string; categoryName: string }[]
  disabled?: boolean
  onRecategorize: (rowId: string, input: RecategorizeRowInput) => void
}

export function ProcessedRow({ row, categories, disabled, onRecategorize }: ProcessedRowProps) {
  const t = useTranslations('Import')
  // Expense rows that created a ledger entry carry its category; linked rows don't
  const canRecategorize =
    row.amount < 0 && !!row.transactionId && !!row.categoryId &&
    (row.status === 'AUTO_CATEGORIZED' || row.status === 'CONFIRMED')
  const [categoryId, setCategoryId] = useState(row.categoryId ?? '')
  const [remember, setRemember] = useState(true)
  const [pattern, setPattern] = useState(row.matchedRulePattern ?? deriveRule(row.description).pattern)
  const changed = categoryId !== (row.categoryId ?? '')

  return (
    <li className="space-y-2 py-2" data-testid="processed-row">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate">{row.description}</p>
          <p className="text-xs text-muted-foreground">
            {formatDay(row.date)}
            {row.matchedRulePattern && <> · {t('review.matchedRule', { pattern: row.matchedRulePattern })}</>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span>{formatSignedAmount(row.amount, row.currency)}</span>
          <Badge variant="outline">{t(`rowStatus.${row.status}`)}</Badge>
        </div>
      </div>
      {canRecategorize && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <NativeSelect
            aria-label={t('review.changeCategory')}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            disabled={disabled}
            className="h-8 w-48"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.categoryName}
              </option>
            ))}
          </NativeSelect>
          {changed && (
            <>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  disabled={disabled}
                />
                {t('review.remember')}
              </label>
              {remember && (
                <Input
                  aria-label={t('review.rulePattern')}
                  title={t('review.ruleHint')}
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  disabled={disabled}
                  className="h-8 w-48"
                />
              )}
              <Button
                size="sm"
                onClick={() =>
                  onRecategorize(row.id, {
                    categoryId,
                    learnRule: remember && pattern.trim() ? { pattern } : null,
                  })
                }
                disabled={disabled || !categoryId}
              >
                {t('review.saveCategory')}
              </Button>
            </>
          )}
        </div>
      )}
    </li>
  )
}
