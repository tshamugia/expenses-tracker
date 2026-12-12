import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import type { ExpenseListItem } from '@/types/expense-types'
import { ExpenseRow } from './expense-row'
import { ExpenseCard } from './expense-card'

const BASE: ExpenseListItem = {
  id: 'exp-1',
  title: 'Gym',
  amount: 30,
  currency: 'GEL',
  category: null,
  icon: null,
  nextDueDate: new Date(2026, 10, 5),
  isOverdue: true,
  isPaid: false,
  isRecurring: true,
  recurrenceRule: 'RRULE:FREQ=MONTHLY;INTERVAL=1',
  paymentCard: null,
}

function renderRow(expense: Partial<ExpenseListItem>, onSkip = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ExpenseRow expense={{ ...BASE, ...expense }} onSkip={onSkip} />
    </NextIntlClientProvider>
  )
  return onSkip
}

describe('ExpenseRow — skip this payment (issue #51)', () => {
  it('offers Skip on an unpaid recurring bill and passes its id', () => {
    const onSkip = renderRow({})

    fireEvent.click(screen.getByRole('button', { name: en.FixedExpenses.skipHint }))

    expect(onSkip).toHaveBeenCalledWith('exp-1')
  })

  it('does not offer Skip on a one-off bill or a paid one', () => {
    renderRow({ isRecurring: false })
    renderRow({ id: 'exp-2', isPaid: true, isOverdue: false })

    expect(screen.queryByRole('button', { name: en.FixedExpenses.skipHint })).toBeNull()
  })

  it('shows how many payments are due when a month was missed', () => {
    renderRow({ dueCount: 2 })
    expect(screen.getByText('2 due')).toBeInTheDocument()
  })

  it('shows no count for a single due payment', () => {
    renderRow({ dueCount: 1 })
    expect(screen.queryByText(/\d due/)).toBeNull()
  })
})

describe('ExpenseCard — skip this payment', () => {
  it('offers Skip on an unpaid recurring bill', () => {
    const onSkip = vi.fn()
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <ExpenseCard expense={{ ...BASE, dueCount: 2 }} onSkip={onSkip} />
      </NextIntlClientProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /skip/i }))

    expect(onSkip).toHaveBeenCalledWith('exp-1')
    expect(screen.getByText('2 due')).toBeInTheDocument()
  })
})
