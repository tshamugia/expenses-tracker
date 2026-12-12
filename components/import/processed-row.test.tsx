import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import type { ImportRowItem } from '@/types/import-types'
import { ProcessedRow } from './processed-row'

const CATEGORIES = [
  { id: 'cat-food', categoryName: 'Food' },
  { id: 'cat-home', categoryName: 'Home' },
]
const autoRow: ImportRowItem = {
  id: 'row-1',
  date: new Date('2026-11-03T00:00:00.000Z'),
  amount: -45.2,
  currency: 'GEL',
  description: 'SHOP GOODWILL TBILISI',
  status: 'AUTO_CATEGORIZED',
  categoryId: 'cat-food',
  transactionId: 'tx-1',
  matchedRulePattern: 'GOODWILL',
  possibleDuplicate: null,
}
const onRecategorize = vi.fn()

function renderRow(row: ImportRowItem) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ul>
        <ProcessedRow row={row} categories={CATEGORIES} onRecategorize={onRecategorize} />
      </ul>
    </NextIntlClientProvider>
  )
}

beforeEach(() => vi.clearAllMocks())

describe('ProcessedRow', () => {
  it('re-categorises an auto-filed expense and re-points the rule that filed it', async () => {
    const user = userEvent.setup()
    renderRow(autoRow)
    expect(screen.getByText(/rule: GOODWILL/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Change category'), 'cat-home')
    expect(screen.getByLabelText('Descriptions containing')).toHaveValue('GOODWILL')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onRecategorize).toHaveBeenCalledWith('row-1', { categoryId: 'cat-home', learnRule: { pattern: 'GOODWILL' } })
  })

  it('offers no category change for duplicates, ignored rows, income or linked entries', () => {
    for (const row of [
      { ...autoRow, status: 'DUPLICATE' as const, transactionId: null },
      { ...autoRow, status: 'IGNORED' as const, transactionId: null },
      { ...autoRow, amount: 3200 },
      { ...autoRow, status: 'CONFIRMED' as const, categoryId: null },
    ]) {
      const { unmount } = renderRow(row)
      expect(screen.queryByLabelText('Change category')).not.toBeInTheDocument()
      unmount()
    }
  })
})
