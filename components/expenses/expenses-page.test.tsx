import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import ka from '@/messages/ka.json'
import type { ExpenseListItem } from '@/types/expense-types'

// The form and its data loaders are not under test here
vi.mock('./expense-form', () => ({ ExpenseForm: () => null }))

import { ExpensesPage } from './expenses-page'

const RENT: ExpenseListItem = {
  id: 'exp-1',
  title: 'Rent',
  amount: 900,
  currency: 'GEL',
  category: 'Housing',
  icon: null,
  nextDueDate: new Date(2026, 11, 20),
  isOverdue: false,
  isPaid: false,
  isRecurring: true,
  recurrenceRule: 'RRULE:FREQ=MONTHLY;INTERVAL=1',
  paymentCard: null,
}

const RATES = { usd: null, eur: null, date: null }

function renderIn(locale: 'en' | 'ka', expenses: ExpenseListItem[]) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ka' ? ka : en}>
      <ExpensesPage
        initialExpenses={expenses}
        categories={[]}
        userId="user-1"
        defaultCurrency="GEL"
        currencyRates={RATES}
      />
    </NextIntlClientProvider>
  )
}

describe('ExpensesPage (i18n)', () => {
  it('renders the header, filters and status in Georgian', () => {
    renderIn('ka', [RENT])
    expect(screen.getByRole('heading', { name: ka.Expenses.page.title })).toBeInTheDocument()
    expect(screen.getByPlaceholderText(ka.Expenses.page.searchPlaceholder)).toBeInTheDocument()
    expect(screen.getAllByText(ka.Expenses.status.pending).length).toBeGreaterThan(0)
    // the "all categories" filter shows every expense by default
    expect(screen.getByText('Rent')).toBeInTheDocument()
  })

  it('shows the empty state in English', () => {
    renderIn('en', [])
    expect(screen.getByText(en.Expenses.page.emptyTitle)).toBeInTheDocument()
    expect(screen.getByText(en.Expenses.page.emptyFirst)).toBeInTheDocument()
  })
})
