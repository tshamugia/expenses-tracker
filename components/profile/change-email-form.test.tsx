import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockUpdateSession, mockRefresh, mockRequest, mockConfirm } = vi.hoisted(() => ({
  mockUpdateSession: vi.fn(),
  mockRefresh: vi.fn(),
  mockRequest: vi.fn(),
  mockConfirm: vi.fn(),
}))

vi.mock('next-auth/react', () => ({ useSession: () => ({ update: mockUpdateSession }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/actions/email-change-actions', () => ({
  requestEmailChange: mockRequest,
  confirmEmailChange: mockConfirm,
}))

import { ChangeEmailForm } from './change-email-form'

async function reachCodeStep() {
  fireEvent.click(screen.getByRole('button', { name: 'Change email' }))
  fireEvent.change(screen.getByLabelText('New email'), { target: { value: 'new@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
  await screen.findByLabelText(/Code sent to/)
  fireEvent.change(screen.getByLabelText(/Code sent to/), { target: { value: '123456' } })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUpdateSession.mockResolvedValue({})
  mockRequest.mockResolvedValue({ success: true, data: { email: 'new@example.com' } })
})

describe('ChangeEmailForm — header refresh', () => {
  it('refetches the client session once the new email is confirmed', async () => {
    mockConfirm.mockResolvedValue({ success: true, data: { email: 'new@example.com' } })
    render(<ChangeEmailForm hasPassword={false} />)

    await reachCodeStep()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(mockUpdateSession).toHaveBeenCalledTimes(1))
    expect(mockConfirm).toHaveBeenCalledWith('123456')
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('leaves the session alone when the code is wrong', async () => {
    mockConfirm.mockResolvedValue({ success: false, error: 'Invalid code' })
    render(<ChangeEmailForm hasPassword={false} />)

    await reachCodeStep()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(mockConfirm).toHaveBeenCalled())
    expect(mockUpdateSession).not.toHaveBeenCalled()
  })
})
