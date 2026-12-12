import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import ka from '@/messages/ka.json'
import type { SerializedCategory } from '@/types/category-types'
import { CategoryTable } from './category-table'

const FOOD = {
  id: 'cat-1',
  userId: 'user-1',
  categoryName: 'Food',
  color: '#ef4444',
  kind: 'VARIABLE',
  monthlyLimit: null,
  limitCurrency: null,
  createdAt: new Date(2026, 0, 15),
  updatedAt: new Date(2026, 0, 15),
} as unknown as SerializedCategory

function renderIn(locale: 'en' | 'ka', categories: SerializedCategory[]) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ka' ? ka : en}>
      <CategoryTable categories={categories} onEdit={vi.fn()} onDelete={vi.fn()} />
    </NextIntlClientProvider>
  )
}

describe('CategoryTable (i18n)', () => {
  it('shows the empty state in Georgian', () => {
    renderIn('ka', [])
    expect(screen.getByText(ka.Categories.table.emptyTitle)).toBeInTheDocument()
  })

  it('labels columns, actions and the created date in the active language', () => {
    renderIn('ka', [FOOD])
    expect(screen.getByText(ka.Categories.table.name)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'რედაქტირება: Food' })).toBeInTheDocument()
    // date-fns Georgian month name, not "Jan"
    expect(screen.queryByText(/Jan/)).toBeNull()
    expect(screen.getByText(/2026/)).toBeInTheDocument()
  })

  it('keeps English for en', () => {
    renderIn('en', [FOOD])
    expect(screen.getByRole('button', { name: 'Delete Food' })).toBeInTheDocument()
    expect(screen.getByText('Jan 15, 2026')).toBeInTheDocument()
  })
})
