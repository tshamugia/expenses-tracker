import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'

const { mockResize, mockToastError } = vi.hoisted(() => ({
  mockResize: vi.fn(),
  mockToastError: vi.fn(),
}))

vi.mock('@/lib/utils/resize-avatar', () => ({ resizeAvatarFile: mockResize }))
vi.mock('sonner', () => ({ toast: { error: mockToastError } }))
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: (props: { src: string; alt: string }) => <img src={props.src} alt={props.alt} />,
}))

import { AvatarUpload } from './avatar-upload'

const RESIZED = 'data:image/webp;base64,UklGRhYAAABXRUJQ'

function renderUpload(onImageChange = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <AvatarUpload onImageChange={onImageChange} onImageDelete={vi.fn()} />
    </NextIntlClientProvider>
  )
  return { onImageChange, input: screen.getByTestId('avatar-file-input') }
}

const fileOf = (type: string, bytes: number) => {
  const file = new File(['x'], 'photo', { type })
  Object.defineProperty(file, 'size', { value: bytes })
  return file
}

beforeEach(() => {
  vi.clearAllMocks()
  mockResize.mockResolvedValue(RESIZED)
})

describe('AvatarUpload', () => {
  it('resizes a normal 6 MB phone photo and passes on the small result', async () => {
    const { onImageChange, input } = renderUpload()
    const photo = fileOf('image/jpeg', 6 * 1024 * 1024)

    fireEvent.change(input, { target: { files: [photo] } })

    await waitFor(() => expect(onImageChange).toHaveBeenCalledWith(RESIZED))
    expect(mockResize).toHaveBeenCalledWith(photo)
    expect(screen.getByAltText('Profile avatar')).toHaveAttribute('src', RESIZED)
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it('refuses a non-image file with a friendly message', async () => {
    const { onImageChange, input } = renderUpload()

    fireEvent.change(input, { target: { files: [fileOf('application/pdf', 1000)] } })

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Please choose an image file.'))
    expect(mockResize).not.toHaveBeenCalled()
    expect(onImageChange).not.toHaveBeenCalled()
  })

  it('refuses a photo over 20 MB before reading it', async () => {
    const { onImageChange, input } = renderUpload()

    fireEvent.change(input, { target: { files: [fileOf('image/jpeg', 21 * 1024 * 1024)] } })

    await waitFor(() => expect(mockToastError).toHaveBeenCalled())
    expect(mockResize).not.toHaveBeenCalled()
    expect(onImageChange).not.toHaveBeenCalled()
  })

  it('explains when the browser cannot read the photo (e.g. HEIC)', async () => {
    mockResize.mockRejectedValue(new Error('Unreadable image'))
    const { onImageChange, input } = renderUpload()

    fireEvent.change(input, { target: { files: [fileOf('image/heic', 3 * 1024 * 1024)] } })

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        "This photo couldn't be read. Please try a JPG, PNG or WEBP file."
      )
    )
    expect(onImageChange).not.toHaveBeenCalled()
  })
})
