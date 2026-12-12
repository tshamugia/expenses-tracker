import { describe, expect, it } from 'vitest'
import {
  AVATAR_ROUTE,
  MAX_AVATAR_DATA_URL_LENGTH,
  avatarSessionUrl,
  computeCenterSquareCrop,
  isAvatarDataUrl,
  parseAvatarDataUrl,
  validateAvatarDataUrl,
} from './avatar'

const webp = (payloadLength = 16) => `data:image/webp;base64,${'A'.repeat(payloadLength)}`

describe('validateAvatarDataUrl', () => {
  it('accepts a small PNG, JPEG, WebP or GIF data URL', () => {
    for (const type of ['png', 'jpeg', 'webp', 'gif']) {
      expect(validateAvatarDataUrl(`data:image/${type};base64,iVBORw0KGgo=`)).toBe('ok')
    }
  })

  it('refuses a data URL over the size limit', () => {
    const big = webp(MAX_AVATAR_DATA_URL_LENGTH)
    expect(big.length).toBeGreaterThan(MAX_AVATAR_DATA_URL_LENGTH)
    expect(validateAvatarDataUrl(big)).toBe('too-large')
  })

  it('accepts a data URL right at the limit', () => {
    const prefix = 'data:image/webp;base64,'
    expect(validateAvatarDataUrl(webp(MAX_AVATAR_DATA_URL_LENGTH - prefix.length))).toBe('ok')
  })

  it('refuses SVG, non-image and non-base64 values', () => {
    expect(validateAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe('invalid')
    expect(validateAvatarDataUrl('data:text/html;base64,PGI+')).toBe('invalid')
    expect(validateAvatarDataUrl('data:image/png,<svg>')).toBe('invalid')
    expect(validateAvatarDataUrl('https://example.com/a.png')).toBe('invalid')
    expect(isAvatarDataUrl('data:image/png;base64,ab cd')).toBe(false)
  })
})

describe('parseAvatarDataUrl', () => {
  it('returns the MIME type and payload', () => {
    expect(parseAvatarDataUrl('data:image/jpeg;base64,/9j/4A==')).toEqual({
      mimeType: 'image/jpeg',
      base64: '/9j/4A==',
    })
  })

  it('returns null for anything else', () => {
    expect(parseAvatarDataUrl('https://lh3.googleusercontent.com/a')).toBeNull()
  })
})

describe('computeCenterSquareCrop', () => {
  it('crops the middle of a landscape photo', () => {
    expect(computeCenterSquareCrop(4000, 3000)).toEqual({ sx: 500, sy: 0, size: 3000 })
  })

  it('crops the middle of a portrait photo', () => {
    expect(computeCenterSquareCrop(3024, 4032)).toEqual({ sx: 0, sy: 504, size: 3024 })
  })

  it('keeps a square photo whole', () => {
    expect(computeCenterSquareCrop(512, 512)).toEqual({ sx: 0, sy: 0, size: 512 })
  })
})

describe('avatarSessionUrl', () => {
  const updatedAt = new Date('2026-12-10T08:00:00.000Z')

  it('replaces a stored data URL with the versioned avatar route', () => {
    expect(avatarSessionUrl(webp(), updatedAt)).toBe(`${AVATAR_ROUTE}?v=${updatedAt.getTime()}`)
  })

  it('keeps other URLs and empty values', () => {
    expect(avatarSessionUrl('https://lh3.googleusercontent.com/a', updatedAt)).toBe(
      'https://lh3.googleusercontent.com/a'
    )
    expect(avatarSessionUrl(null, updatedAt)).toBeNull()
    expect(avatarSessionUrl('', updatedAt)).toBeNull()
  })
})
