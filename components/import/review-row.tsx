'use client'

/**
 * One row of the import review queue: the bank's line, with what the user
 * can change before it enters the ledger (category or income source,
 * description, date), the rule to learn for next time (expenses), and three
 * ways out — confirm, ignore, or "already
 * recorded" when it matches an entry they made by hand.
 */

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check, Link2, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { deriveRule } from '@/lib/services/statement-import/categorizer'
import type { ImportRowItem, ReviewRowInput } from '@/types/import-types'
import { formatDay, formatSignedAmount, fromDayInput, toDayInput } from './format'
import { NativeSelect } from './native-select'

export interface ReviewRowProps {
  row: ImportRowItem
  categories: { id: string; categoryName: string }[]
  incomeSources: { id: string; name: string }[]
  disabled?: boolean
  onReview: (rowId: string, input: ReviewRowInput) => void
}

export function ReviewRow({ row, categories, incomeSources, disabled, onReview }: ReviewRowProps) {
  const t = useTranslations('Import.review')
  const isExpense = row.amount < 0
  const [categoryId, setCategoryId] = useState(row.categoryId ?? '')
  const [incomeSourceId, setIncomeSourceId] = useState('')
  const [description, setDescription] = useState(row.description)
  const [date, setDate] = useState(toDayInput(row.date))
  const [remember, setRemember] = useState(true)
  const [pattern, setPattern] = useState(() => deriveRule(row.description).pattern)

  const confirm = () =>
    onReview(row.id, {
      action: 'confirm',
      ...(isExpense
        ? { categoryId, learnRule: remember && pattern.trim() ? { pattern } : null }
        : { incomeSourceId: incomeSourceId || null }),
      description,
      date: fromDayInput(date),
    })

  return (
    <li className="space-y-3 rounded-lg border p-3" data-testid="review-row">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-medium">{row.description}</p>
          <p className="text-xs text-muted-foreground">{formatDay(row.date)}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{isExpense ? t('expense') : t('income')}</Badge>
          <span className={isExpense ? 'font-semibold' : 'font-semibold text-green-600 dark:text-green-400'}>
            {formatSignedAmount(row.amount, row.currency)}
          </span>
        </div>
      </div>

      {row.possibleDuplicate && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {t('possibleDuplicate', {
            date: formatDay(row.possibleDuplicate.date),
            amount: `${row.possibleDuplicate.amount.toFixed(2)} ${row.possibleDuplicate.currency}`,
          })}
          {row.possibleDuplicate.description && ` — ${row.possibleDuplicate.description}`}
          {row.possibleDuplicate.categoryName && ` (${row.possibleDuplicate.categoryName})`}
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_10rem]">
        {isExpense ? (
          <NativeSelect
            aria-label={t('category')}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            disabled={disabled}
          >
            <option value="">{t('chooseCategory')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.categoryName}
              </option>
            ))}
          </NativeSelect>
        ) : (
          <NativeSelect
            aria-label={t('incomeSource')}
            value={incomeSourceId}
            onChange={(e) => setIncomeSourceId(e.target.value)}
            disabled={disabled}
          >
            <option value="">{t('noIncomeSource')}</option>
            {incomeSources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        )}
        <Input
          aria-label={t('descriptionLabel')}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={disabled}
        />
        <Input
          aria-label={t('dateLabel')}
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          disabled={disabled}
        />
      </div>

      {isExpense && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              disabled={disabled}
            />
            {t('remember')}
          </label>
          {remember && (
            <Input
              aria-label={t('rulePattern')}
              title={t('ruleHint')}
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              disabled={disabled}
              className="h-8 w-48"
            />
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="gap-1" onClick={confirm} disabled={disabled || (isExpense && !categoryId) || !date}>
          <Check className="h-4 w-4" />
          {t('confirm')}
        </Button>
        {row.possibleDuplicate && (
          <Button
            size="sm"
            variant="secondary"
            className="gap-1"
            onClick={() => onReview(row.id, { action: 'link', transactionId: row.possibleDuplicate!.id })}
            disabled={disabled}
          >
            <Link2 className="h-4 w-4" />
            {t('link')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="gap-1"
          onClick={() => onReview(row.id, { action: 'ignore' })}
          disabled={disabled}
        >
          <X className="h-4 w-4" />
          {t('ignore')}
        </Button>
      </div>
    </li>
  )
}
