import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import ka from '@/messages/ka.json'
import type { Notification } from '@/types/notification-types'

const { mockRefresh, mockMarkAll, mockDeleteRead, mockToastSuccess } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockMarkAll: vi.fn(),
  mockDeleteRead: vi.fn(),
  mockToastSuccess: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))
vi.mock('sonner', () => ({ toast: { success: mockToastSuccess, error: vi.fn() } }))
vi.mock('@/lib/actions/notification-actions', () => ({
  markAllNotificationsAsRead: mockMarkAll,
  deleteAllReadNotifications: mockDeleteRead,
  deleteNotification: vi.fn(),
}))

import { NotificationList } from './notification-list'

const notification = (id: string, isRead: boolean): Notification =>
  ({
    id,
    userId: 'user-1',
    type: 'payment',
    title: `Title ${id}`,
    message: `Message ${id}`,
    isRead,
    actionUrl: null,
    metadata: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as Notification

function renderList(locale: 'en' | 'ka', notifications: Notification[]) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ka' ? ka : en}>
      <NotificationList notifications={notifications} />
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('NotificationList', () => {
  it('shows the English empty state and actions by default', () => {
    renderList('en', [])

    expect(screen.getByText('No notifications')).toBeInTheDocument()
    expect(screen.getByText('No notifications yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Mark All Read/ })).toBeDisabled()
  })

  it('shows the Georgian empty state and actions in ka', () => {
    renderList('ka', [])

    expect(screen.getByText('შეტყობინებები არ არის')).toBeInTheDocument()
    expect(screen.getByText('შეტყობინებები ჯერ არ არის')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ყველას წაკითხულად მონიშვნა/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /წაკითხულების წაშლა/ })).toBeInTheDocument()
    expect(screen.queryByText('No notifications')).not.toBeInTheDocument()
  })

  it('reports the marked count with a plural-aware message', async () => {
    mockMarkAll.mockResolvedValue({ success: true, data: { count: 1 } })
    renderList('en', [notification('n1', false)])

    fireEvent.click(screen.getByRole('button', { name: /Mark All Read/ }))

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('1 notification marked as read'))
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('translates the item text in ka', () => {
    renderList('ka', [notification('n1', false)])

    expect(screen.getByText('Title n1')).toBeInTheDocument()
    expect(screen.getByText('დაწვრილებით')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'შეტყობინების წაშლა' })).toBeInTheDocument()
  })
})
