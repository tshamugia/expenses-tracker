import { describe, expect, it, vi } from 'vitest'
import { encodeAvatarCanvas } from './resize-avatar'

const fakeCanvas = (supportsWebp: boolean) => {
  const toDataURL = vi.fn((type: string) =>
    type === 'image/webp' && !supportsWebp
      ? 'data:image/png;base64,AAAA' // browsers fall back to PNG for unknown types
      : `data:${type};base64,AAAA`
  )
  return { canvas: { toDataURL } as unknown as HTMLCanvasElement, toDataURL }
}

describe('encodeAvatarCanvas', () => {
  it('encodes as WebP when the browser supports it', () => {
    const { canvas, toDataURL } = fakeCanvas(true)
    expect(encodeAvatarCanvas(canvas)).toBe('data:image/webp;base64,AAAA')
    expect(toDataURL).toHaveBeenCalledTimes(1)
  })

  it('falls back to JPEG (not a large PNG) when WebP encoding is unsupported', () => {
    const { canvas, toDataURL } = fakeCanvas(false)
    expect(encodeAvatarCanvas(canvas)).toBe('data:image/jpeg;base64,AAAA')
    expect(toDataURL).toHaveBeenLastCalledWith('image/jpeg', 0.85)
  })
})
