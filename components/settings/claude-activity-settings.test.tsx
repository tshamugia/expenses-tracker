import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import {
  confirmPendingClaudeAction,
  listClaudeActivity,
  rejectPendingClaudeAction,
} from '@/lib/actions/mcp-activity-actions'
import type { ActivityItem, ActivityPage, PendingActionItem } from '@/types/mcp-types'
import { ClaudeActivitySettings, summarizePayload } from './claude-activity-settings'

vi.mock('@/lib/actions/mcp-activity-actions', () => ({
  listClaudeActivity: vi.fn(),
  confirmPendingClaudeAction: vi.fn(),
  rejectPendingClaudeAction: vi.fn(),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const item = (over: Partial<ActivityItem> = {}): ActivityItem => ({
  id: 'a1',
  actor: 'CLAUDE',
  action: 'add_transaction',
  clientName: 'Claude',
  payload: { amount: 45, currency: 'GEL', categoryName: 'Food' },
  result: 'SUCCESS',
  message: null,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  ...over,
})

const page = (over: Partial<ActivityPage> = {}): ActivityPage => ({
  items: [item()],
  page: 1,
  pageSize: 20,
  total: 1,
  hasMore: false,
  ...over,
})

const proposal = (over: Partial<PendingActionItem> = {}): PendingActionItem => ({
  id: 'pa-1',
  action: 'apply_prepayment',
  payload: { debtId: 'd1', type: 'lump_sum', amount: 2000 },
  clientName: 'Claude',
  subject: 'Car loan',
  currency: 'GEL',
  expiresAt: new Date('2026-12-12T10:15:00Z'),
  createdAt: new Date('2026-12-12T10:00:00Z'),
  ...over,
})

function renderIt(initial: ActivityPage | null, pending: PendingActionItem[] = []) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ClaudeActivitySettings initial={initial} pending={pending} />
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('summarizePayload', () => {
  it('lists up to four scalar fields and skips nested values', () => {
    expect(summarizePayload({ a: 1, b: 'x', c: { d: 1 }, e: true, f: 2, g: 3 })).toBe('a: 1 · b: x · e: true · f: 2')
    expect(summarizePayload(null)).toBe('')
    expect(summarizePayload(['x'])).toBe('')
  })
})

describe('ClaudeActivitySettings', () => {
  it('shows the empty state', () => {
    renderIt(page({ items: [], total: 0 }))
    expect(screen.getByText(en.ClaudeActivity.empty)).toBeInTheDocument()
  })

  it('shows a load error when the first page failed', () => {
    renderIt(null)
    expect(screen.getByText(en.ClaudeActivity.loadError)).toBeInTheDocument()
  })

  it('renders tool, outcome, client, input summary and rejection reason', () => {
    renderIt(
      page({
        items: [
          item(),
          item({ id: 'a2', action: 'apply_prepayment', result: 'REJECTED', message: 'Debt not found', payload: {} }),
        ],
        total: 2,
      })
    )
    expect(screen.getByText('add_transaction')).toBeInTheDocument()
    expect(screen.getByText('amount: 45 · currency: GEL · categoryName: Food')).toBeInTheDocument()
    expect(screen.getByText(en.ClaudeActivity.result.SUCCESS)).toBeInTheDocument()
    expect(screen.getByText(en.ClaudeActivity.result.REJECTED)).toBeInTheDocument()
    expect(screen.getByText('Debt not found')).toBeInTheDocument()
    expect(screen.getAllByText(/By Claude/)).toHaveLength(2)
    // No pagination for a single page.
    expect(screen.queryByRole('button', { name: /Older/ })).not.toBeInTheDocument()
  })

  it('pages through older entries with the Server Action', async () => {
    const user = userEvent.setup()
    vi.mocked(listClaudeActivity).mockResolvedValue({
      success: true,
      data: page({ items: [item({ id: 'old', action: 'contribute_to_goal' })], page: 2, total: 25, hasMore: false }),
    })
    renderIt(page({ total: 25, hasMore: true }))
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Older/ }))
    await waitFor(() => expect(screen.getByText('contribute_to_goal')).toBeInTheDocument())
    expect(listClaudeActivity).toHaveBeenCalledWith(2)
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Older/ })).toBeDisabled()
  })
})

describe('ClaudeActivitySettings — proposals awaiting confirmation', () => {
  it('shows no confirmation section when nothing is pending', () => {
    renderIt(page())
    expect(screen.queryByTestId('claude-pending')).not.toBeInTheDocument()
  })

  it('describes each proposal with its target, kind and proposer', () => {
    renderIt(page(), [
      proposal(),
      proposal({ id: 'pa-2', action: 'contribute_to_goal', payload: { goalId: 'g', amount: 50 }, subject: 'Laptop' }),
    ])
    expect(screen.getByText(en.ClaudeActivity.pendingTitle)).toBeInTheDocument()
    expect(screen.getByText(/Prepay .*2,000.* on a debt/)).toBeInTheDocument()
    expect(screen.getByText('Car loan · one-off payment')).toBeInTheDocument()
    expect(screen.getByText(/Put .*50.* into a goal/)).toBeInTheDocument()
    expect(screen.getByText('Laptop')).toBeInTheDocument()
    expect(screen.getAllByText(/Proposed by Claude/)).toHaveLength(2)
  })

  it('confirm calls the action for that proposal, removes it and refreshes the log', async () => {
    const user = userEvent.setup()
    vi.mocked(confirmPendingClaudeAction).mockResolvedValue({ success: true, data: { action: 'apply_prepayment' } })
    vi.mocked(listClaudeActivity).mockResolvedValue({
      success: true,
      data: page({ items: [item({ id: 'n', action: 'apply_prepayment', actor: 'USER' })] }),
    })
    renderIt(page(), [proposal()])

    await user.click(screen.getByRole('button', { name: /^Confirm:/ }))

    await waitFor(() => expect(screen.queryByTestId('claude-pending')).not.toBeInTheDocument())
    expect(confirmPendingClaudeAction).toHaveBeenCalledWith('pa-1')
    expect(rejectPendingClaudeAction).not.toHaveBeenCalled()
    expect(listClaudeActivity).toHaveBeenCalledWith(1)
    expect(screen.getByText(/By you/)).toBeInTheDocument()
    expect(refresh).toHaveBeenCalled()
  })

  it('reject calls the reject action and never the confirm action', async () => {
    const user = userEvent.setup()
    vi.mocked(rejectPendingClaudeAction).mockResolvedValue({ success: true, data: undefined })
    vi.mocked(listClaudeActivity).mockResolvedValue({ success: true, data: page() })
    renderIt(page(), [proposal()])

    await user.click(screen.getByRole('button', { name: /^Reject:/ }))

    await waitFor(() => expect(rejectPendingClaudeAction).toHaveBeenCalledWith('pa-1'))
    expect(confirmPendingClaudeAction).not.toHaveBeenCalled()
  })
})
