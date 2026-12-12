import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import type { ImportRowItem } from '@/types/import-types'
import { ReviewRow } from './review-row'

const CATEGORIES = [
  { id: 'cat-1', categoryName: 'Food' },
  { id: 'cat-2', categoryName: 'Transport' },
]
const SOURCES = [{ id: 'src-1', name: 'Freelance' }]

const expense: ImportRowItem = {
  id: 'row-1',
  date: new Date('2026-11-18T00:00:00.000Z'),
  amount: -18,
  currency: 'GEL',
  description: 'RESTAURANT KAKHELEBI',
  status: 'NEEDS_REVIEW',
  categoryId: null,
  transactionId: null,
  matchedRulePattern: null,
  possibleDuplicate: null,
}

const onReview = vi.fn()

function renderRow(row: ImportRowItem) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ul>
        <ReviewRow row={row} categories={CATEGORIES} incomeSources={SOURCES} onReview={onReview} />
      </ul>
    </NextIntlClientProvider>
  )
}

beforeEach(() => vi.clearAllMocks())

describe('ReviewRow', () => {
  it('confirms an expense only after a category is chosen, with edits', async () => {
    const user = userEvent.setup()
    renderRow(expense)

    const confirm = screen.getByRole('button', { name: 'Confirm' })
    expect(confirm).toBeDisabled()

    await user.selectOptions(screen.getByLabelText('Category'), 'cat-1')
    const description = screen.getByLabelText('Description')
    await user.clear(description)
    await user.type(description, 'Dinner')
    await user.click(confirm)

    expect(onReview).toHaveBeenCalledWith('row-1', {
      action: 'confirm',
      categoryId: 'cat-1',
      learnRule: { pattern: 'RESTAURANT' },
      description: 'Dinner',
      date: new Date('2026-11-18T00:00:00.000Z'),
    })
  })

  it('learns an edited pattern, or nothing when "remember" is unticked', async () => {
    const user = userEvent.setup()
    renderRow(expense)
    await user.selectOptions(screen.getByLabelText('Category'), 'cat-2')
    const pattern = screen.getByLabelText('Descriptions containing')
    expect(pattern).toHaveValue('RESTAURANT')
    await user.clear(pattern)
    await user.type(pattern, 'KAKHELEBI')
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onReview).toHaveBeenLastCalledWith('row-1', expect.objectContaining({ learnRule: { pattern: 'KAKHELEBI' } }))

    await user.click(screen.getByLabelText('Remember for next time'))
    expect(screen.queryByLabelText('Descriptions containing')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onReview).toHaveBeenLastCalledWith('row-1', expect.objectContaining({ learnRule: null }))
  })

  it('confirms income with an optional source', async () => {
    const user = userEvent.setup()
    renderRow({ ...expense, amount: 3200, description: 'SALARY' })

    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Remember for next time')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onReview).toHaveBeenCalledWith('row-1', expect.objectContaining({ action: 'confirm', incomeSourceId: null }))
  })

  it('ignores a row', async () => {
    const user = userEvent.setup()
    renderRow(expense)
    await user.click(screen.getByRole('button', { name: 'Ignore' }))
    expect(onReview).toHaveBeenCalledWith('row-1', { action: 'ignore' })
  })

  it('offers linking only when a manual entry looks the same', async () => {
    const user = userEvent.setup()
    const { unmount } = renderRow(expense)
    expect(screen.queryByRole('button', { name: 'Already recorded' })).not.toBeInTheDocument()
    unmount()

    renderRow({
      ...expense,
      possibleDuplicate: {
        id: 'manual-1',
        date: new Date('2026-11-17T00:00:00.000Z'),
        amount: 18,
        currency: 'GEL',
        description: 'Dinner',
        categoryName: 'Food',
      },
    })
    expect(screen.getByText(/Looks like an entry you already have: 17.11.2026/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Already recorded' }))
    expect(onReview).toHaveBeenCalledWith('row-1', { action: 'link', transactionId: 'manual-1' })
  })
})
