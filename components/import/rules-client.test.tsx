import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import { RulesClient } from './rules-client'

const { mockUpdate, mockDelete, mockRefresh } = vi.hoisted(() => ({
  mockUpdate: vi.fn(),
  mockDelete: vi.fn(),
  mockRefresh: vi.fn(),
}))
vi.mock('@/lib/actions/import-actions', () => ({
  updateCategoryRule: mockUpdate,
  deleteCategoryRule: mockDelete,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const CATEGORIES = [
  { id: 'cat-food', categoryName: 'Food' },
  { id: 'cat-home', categoryName: 'Home' },
]
const RULE = {
  id: 'rule-1',
  pattern: 'GOODWILL',
  categoryId: 'cat-food',
  categoryName: 'Food',
  categoryColor: '#22c55e',
  hitCount: 4,
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
}

function renderRules(rules = [RULE]) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <RulesClient rules={rules} categories={CATEGORIES} />
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUpdate.mockResolvedValue({ success: true, data: RULE })
  mockDelete.mockResolvedValue({ success: true, data: undefined })
})

describe('RulesClient', () => {
  it('shows an empty state', () => {
    renderRules([])
    expect(screen.getByText(/No rules yet/)).toBeInTheDocument()
  })

  it('saves only the changed fields of a rule', async () => {
    const user = userEvent.setup()
    renderRules()
    expect(screen.getByText('4 times')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()

    await user.selectOptions(screen.getByLabelText('Category'), 'cat-home')
    await user.click(save)
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('rule-1', { categoryId: 'cat-home' }))
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('deletes a rule', async () => {
    const user = userEvent.setup()
    renderRules()
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('rule-1'))
  })
})
