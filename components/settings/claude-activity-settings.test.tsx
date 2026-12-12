import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import { listClaudeActivity } from '@/lib/actions/mcp-activity-actions'
import type { ActivityItem, ActivityPage } from '@/types/mcp-types'
import { ClaudeActivitySettings, summarizePayload } from './claude-activity-settings'

vi.mock('@/lib/actions/mcp-activity-actions', () => ({ listClaudeActivity: vi.fn() }))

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

function renderIt(initial: ActivityPage | null) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ClaudeActivitySettings initial={initial} />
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
