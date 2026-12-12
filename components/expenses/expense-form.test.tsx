import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExpenseListItem } from '@/types/expense-types'
import { ExpenseForm } from './expense-form'
import { DefaultCurrencyProvider } from '@/components/providers/default-currency-provider'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/actions/category-actions', () => ({
  getUserCategories: vi.fn(),
  createCategory: vi.fn(),
}))
vi.mock('@/lib/actions/payment-card-actions', () => ({
  getUserPaymentCards: vi.fn(),
  createPaymentCard: vi.fn(),
}))

import { getUserCategories } from '@/lib/actions/category-actions'
import { getUserPaymentCards } from '@/lib/actions/payment-card-actions'

const NOTES_PLACEHOLDER = 'Add any notes about this expense...'

const EXPENSE: ExpenseListItem = {
  id: 'exp-1',
  title: 'Gym',
  amount: 60,
  currency: 'GEL',
  category: 'Health',
  icon: null,
  nextDueDate: new Date('2026-12-20T00:00:00.000Z'),
  isOverdue: false,
  isPaid: false,
  isRecurring: false,
  recurrenceRule: null,
  paymentCard: null,
  description: 'Monthly membership, cancel in March',
}

// The expense's category must exist in the user's list: the select drops a
// value that has no matching option, which would fail form validation.
const HEALTH = {
  id: 'cat-1',
  userId: 'user-1',
  categoryName: 'Health',
  color: '#3b82f6',
  kind: 'VARIABLE',
  monthlyLimit: null,
  limitCurrency: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
}

const onSubmit = vi.fn()
const onClose = vi.fn()

// The form re-applies initialData once categories and cards finish loading, so
// wait for every select to be enabled before interacting with the fields.
async function waitForDataLoaded() {
  await waitFor(() => {
    expect(getUserPaymentCards).toHaveBeenCalled()
    for (const select of screen.getAllByRole('combobox')) {
      expect(select).toBeEnabled()
    }
  })
}

function renderForm(initialData: ExpenseListItem | null) {
  return render(
    <ExpenseForm
      isOpen
      onClose={onClose}
      onSubmit={onSubmit}
      initialData={initialData}
      userId="user-1"
    />
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getUserCategories).mockResolvedValue([HEALTH])
  vi.mocked(getUserPaymentCards).mockResolvedValue([])
  onSubmit.mockResolvedValue(undefined)
})

describe('ExpenseForm (edit mode)', () => {
  it('pre-fills the notes field with the existing description', async () => {
    renderForm(EXPENSE)

    await waitForDataLoaded()
    expect(screen.getByPlaceholderText(NOTES_PLACEHOLDER)).toHaveValue(
      'Monthly membership, cancel in March'
    )
  })

  it('submits the existing description unchanged when only another field is edited', async () => {
    const user = userEvent.setup()
    renderForm(EXPENSE)

    await waitForDataLoaded()
    expect(screen.getByPlaceholderText(NOTES_PLACEHOLDER)).toHaveValue(
      'Monthly membership, cancel in March'
    )

    const title = screen.getByDisplayValue('Gym')
    await user.clear(title)
    await user.type(title, 'Gym & pool')
    await user.click(screen.getByRole('button', { name: /Update Expense/ }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Gym & pool',
        notes: 'Monthly membership, cancel in March',
      })
    )
  })

  it('leaves notes empty when the expense has no description', async () => {
    renderForm({ ...EXPENSE, description: null })

    await waitForDataLoaded()
    expect(screen.getByPlaceholderText(NOTES_PLACEHOLDER)).toHaveValue('')
  })
})

/** Text shown on the currency select's trigger (e.g. "$ USD - US Dollar"). */
function currencyTriggerText() {
  const trigger = screen
    .getAllByRole('combobox')
    .find((c) => /(GEL|USD|EUR) - /.test(c.textContent ?? ''))
  return trigger?.textContent ?? ''
}

describe('ExpenseForm (create mode)', () => {
  it("pre-selects the user's default currency", async () => {
    render(
      <DefaultCurrencyProvider currency="USD">
        <ExpenseForm isOpen onClose={onClose} onSubmit={onSubmit} initialData={null} userId="user-1" />
      </DefaultCurrencyProvider>
    )

    await waitForDataLoaded()
    expect(currencyTriggerText()).toMatch(/USD - /)
  })

  it('keeps the expense currency when editing', async () => {
    render(
      <DefaultCurrencyProvider currency="USD">
        <ExpenseForm isOpen onClose={onClose} onSubmit={onSubmit} initialData={EXPENSE} userId="user-1" />
      </DefaultCurrencyProvider>
    )

    await waitForDataLoaded()
    expect(currencyTriggerText()).toMatch(/GEL - /)
  })
})

// Issue #42 — the device is in Tbilisi (UTC+4); the date field must show the
// local day, not the UTC one
describe('ExpenseForm date field in Tbilisi', () => {
  const originalTZ = process.env.TZ
  beforeEach(() => {
    process.env.TZ = 'Asia/Tbilisi'
  })
  afterEach(() => {
    vi.useRealTimers()
    if (originalTZ === undefined) delete process.env.TZ
    else process.env.TZ = originalTZ
  })

  function dateInput(): HTMLInputElement {
    const input = document.querySelector('input[type="date"]')
    if (!input) throw new Error('date input not found')
    return input as HTMLInputElement
  }

  it('defaults a new expense to today just after midnight, not yesterday', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T21:30:00Z')) // 01:30 on Dec 1 in Tbilisi
    renderForm(null)

    await waitForDataLoaded()
    expect(dateInput()).toHaveValue('2026-12-01')
  })

  it('shows a stored due date on its own day when editing', async () => {
    renderForm({ ...EXPENSE, nextDueDate: new Date('2026-12-20T00:00:00.000Z') })

    await waitForDataLoaded()
    expect(dateInput()).toHaveValue('2026-12-20')
  })
})
