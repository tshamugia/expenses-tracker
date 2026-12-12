'use client'

/** /import/rules — the learnt categorisation rules, editable and deletable. */

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { deleteCategoryRule, updateCategoryRule } from '@/lib/actions/import-actions'
import type { CategoryRuleItem } from '@/types/import-types'
import { NativeSelect } from './native-select'

interface RulesClientProps {
  rules: CategoryRuleItem[]
  categories: { id: string; categoryName: string }[]
}

function RuleRow({
  rule,
  categories,
  disabled,
  onSave,
  onDelete,
}: {
  rule: CategoryRuleItem
  categories: RulesClientProps['categories']
  disabled: boolean
  onSave: (id: string, input: { pattern?: string; categoryId?: string }) => void
  onDelete: (id: string) => void
}) {
  const t = useTranslations('ImportRules')
  const [pattern, setPattern] = useState(rule.pattern)
  const [categoryId, setCategoryId] = useState(rule.categoryId)
  const changed = pattern !== rule.pattern || categoryId !== rule.categoryId

  return (
    <li className="grid items-center gap-2 py-3 sm:grid-cols-[1fr_12rem_6rem_auto]" data-testid="rule-row">
      <Input aria-label={t('pattern')} value={pattern} onChange={(e) => setPattern(e.target.value)} disabled={disabled} />
      <NativeSelect
        aria-label={t('category')}
        value={categoryId}
        onChange={(e) => setCategoryId(e.target.value)}
        disabled={disabled}
      >
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.categoryName}
          </option>
        ))}
      </NativeSelect>
      <span className="text-sm text-muted-foreground">{t('hitCount', { count: rule.hitCount })}</span>
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() =>
            onSave(rule.id, {
              ...(pattern !== rule.pattern && { pattern }),
              ...(categoryId !== rule.categoryId && { categoryId }),
            })
          }
          disabled={disabled || !changed}
        >
          {t('save')}
        </Button>
        <Button size="sm" variant="ghost" aria-label={t('delete')} onClick={() => onDelete(rule.id)} disabled={disabled}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </li>
  )
}

export function RulesClient({ rules, categories }: RulesClientProps) {
  const t = useTranslations('ImportRules')
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const handleSave = (id: string, input: { pattern?: string; categoryId?: string }) => {
    startTransition(async () => {
      const result = await updateCategoryRule(id, input)
      if (result.success) toast.success(t('saved'))
      else toast.error(t('saveFailed'), { description: result.error })
      router.refresh()
    })
  }

  const handleDelete = (id: string) => {
    startTransition(async () => {
      const result = await deleteCategoryRule(id)
      if (result.success) toast.success(t('deleted'))
      else toast.error(t('deleteFailed'), { description: result.error })
      router.refresh()
    })
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Button asChild variant="ghost" size="sm" className="-ml-3 gap-1">
          <Link href="/import">
            <ArrowLeft className="h-4 w-4" />
            {t('back')}
          </Link>
        </Button>
        <h1 className="text-2xl font-bold">{t('title')}</h1>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="sr-only">{t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </CardHeader>
        <CardContent>
          {rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            <ul className="divide-y">
              {rules.map((rule) => (
                <RuleRow
                  key={`${rule.id}-${rule.pattern}-${rule.categoryId}`}
                  rule={rule}
                  categories={categories}
                  disabled={isPending}
                  onSave={handleSave}
                  onDelete={handleDelete}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
