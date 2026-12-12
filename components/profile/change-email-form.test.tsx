import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import ka from '@/messages/ka.json'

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

function renderIn(locale: 'en' | 'ka', ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ka' ? ka : en}>
      {ui}
    </NextIntlClientProvider>
  )
}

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
    renderIn('en', <ChangeEmailForm hasPassword={false} />)

    await reachCodeStep()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(mockUpdateSession).toHaveBeenCalledTimes(1))
    expect(mockConfirm).toHaveBeenCalledWith('123456')
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('leaves the session alone when the code is wrong', async () => {
    mockConfirm.mockResolvedValue({ success: false, error: 'Invalid code' })
    renderIn('en', <ChangeEmailForm hasPassword={false} />)

    await reachCodeStep()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(mockConfirm).toHaveBeenCalled())
    expect(mockUpdateSession).not.toHaveBeenCalled()
  })
})

describe('ChangeEmailForm — language', () => {
  it('shows the Georgian labels in ka', async () => {
    renderIn('ka', <ChangeEmailForm hasPassword />)

    fireEvent.click(screen.getByRole('button', { name: 'ელფოსტის შეცვლა' }))
    expect(screen.getByLabelText('ახალი ელფოსტა')).toBeInTheDocument()
    expect(screen.getByLabelText('მიმდინარე პაროლი')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'კოდის გაგზავნა' })).toBeDisabled()
    expect(screen.queryByText('Change email')).not.toBeInTheDocument()
  })
})
