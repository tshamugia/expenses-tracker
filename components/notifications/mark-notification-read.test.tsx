import { render, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { markNotificationAsRead, refresh } = vi.hoisted(() => ({
  markNotificationAsRead: vi.fn(),
  refresh: vi.fn(),
}))

vi.mock('@/lib/actions/notification-actions', () => ({ markNotificationAsRead }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { MarkNotificationRead } from './mark-notification-read'

beforeEach(() => {
  markNotificationAsRead.mockReset()
  refresh.mockReset()
})

describe('MarkNotificationRead', () => {
  it('marks the notification as read through the action once, then refreshes', async () => {
    markNotificationAsRead.mockResolvedValue({ success: true, data: {} })

    render(
      <StrictMode>
        <MarkNotificationRead notificationId="n1" />
      </StrictMode>
    )

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(markNotificationAsRead).toHaveBeenCalledTimes(1)
    expect(markNotificationAsRead).toHaveBeenCalledWith('n1')
  })

  it('does not refresh when the action fails', async () => {
    markNotificationAsRead.mockResolvedValue({ success: false, error: 'nope' })

    render(<MarkNotificationRead notificationId="n1" />)

    await waitFor(() => expect(markNotificationAsRead).toHaveBeenCalledTimes(1))
    expect(refresh).not.toHaveBeenCalled()
  })
})
