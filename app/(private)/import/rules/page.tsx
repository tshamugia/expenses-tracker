import { getTranslations } from 'next-intl/server'
import { RulesClient } from '@/components/import/rules-client'
import { getUserCategories } from '@/lib/actions/category-actions'
import { getCategoryRules } from '@/lib/actions/import-actions'
import { getAuthUserId } from '@/lib/auth/get-session'

// Server Component — learnt categorisation rules for statement import (Phase 6A)
export default async function ImportRulesPage() {
  await getAuthUserId() // redirects to /login when unauthenticated
  const [result, categories] = await Promise.all([getCategoryRules(), getUserCategories()])

  if (!result.success || !result.data) {
    const t = await getTranslations('ImportRules')
    return (
      <div className="py-24 text-center text-muted-foreground">
        {t('loadFailed', { error: result.error ?? '' })}
      </div>
    )
  }

  return (
    <RulesClient
      rules={result.data}
      categories={categories.map((c) => ({ id: c.id, categoryName: c.categoryName }))}
    />
  )
}
