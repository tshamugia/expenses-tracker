import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockUpdateSession, mockRefresh, mockUpdateProfile, mockDeleteAvatar } = vi.hoisted(() => ({
  mockUpdateSession: vi.fn(),
  mockRefresh: vi.fn(),
  mockUpdateProfile: vi.fn(),
  mockDeleteAvatar: vi.fn(),
}))

vi.mock('next-auth/react', () => ({ useSession: () => ({ update: mockUpdateSession }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/actions/user-actions', () => ({
  updateUserProfile: mockUpdateProfile,
  deleteUserAvatar: mockDeleteAvatar,
}))
vi.mock('@/lib/actions/email-change-actions', () => ({
  requestEmailChange: vi.fn(),
  confirmEmailChange: vi.fn(),
}))
vi.mock('./avatar-upload', () => ({
  AvatarUpload: ({ onImageDelete }: { onImageDelete: () => void }) => (
    <button type="button" onClick={onImageDelete}>
      delete avatar
    </button>
  ),
}))

import { ProfileForm } from './profile-form'

const user = {
  id: 'user-1',
  email: 'me@example.com',
  name: 'Old Name',
  image: 'data:image/webp;base64,AAAA',
  provider: null,
  hasPassword: true,
  createdAt: new Date(2026, 0, 1),
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUpdateSession.mockResolvedValue({})
  mockUpdateProfile.mockResolvedValue({ success: true, data: { ...user, name: 'New Name' } })
  mockDeleteAvatar.mockResolvedValue({ success: true, data: { ...user, image: null } })
})

describe('ProfileForm — header refresh', () => {
  it('refetches the client session (header) after saving the profile', async () => {
    render(<ProfileForm user={user} />)

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Name' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() => expect(mockUpdateSession).toHaveBeenCalledTimes(1))
    expect(mockUpdateProfile).toHaveBeenCalledWith(expect.objectContaining({ name: 'New Name' }))
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('refetches the client session after deleting the avatar', async () => {
    render(<ProfileForm user={user} />)

    fireEvent.click(screen.getByRole('button', { name: 'delete avatar' }))

    await waitFor(() => expect(mockUpdateSession).toHaveBeenCalledTimes(1))
    expect(mockDeleteAvatar).toHaveBeenCalled()
  })

  it('does not refetch the session when saving fails', async () => {
    mockUpdateProfile.mockResolvedValue({ success: false, error: 'Failed to update profile' })
    render(<ProfileForm user={user} />)

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalled())
    expect(mockUpdateSession).not.toHaveBeenCalled()
    expect(mockRefresh).not.toHaveBeenCalled()
  })
})
