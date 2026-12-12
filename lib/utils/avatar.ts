/**
 * Avatar rules shared by the upload component, the profile Server Action,
 * the session callback and the avatar route.
 *
 * Avatars are stored as a small data URL in User.image (there is no object
 * storage yet). The browser resizes every upload to a square of
 * AVATAR_SIZE_PX before sending it, so a normal phone photo fits well within
 * the Server Action body limit, and the server refuses anything larger than
 * MAX_AVATAR_DATA_URL_LENGTH.
 */

/** Edge of the square avatar the browser produces, in pixels. */
export const AVATAR_SIZE_PX = 256

/** Largest photo the browser will try to read before resizing it (20 MB). */
export const MAX_AVATAR_SOURCE_BYTES = 20 * 1024 * 1024

/**
 * Longest data URL the server stores (~300 KB of text, ~220 KB of image).
 * A 256 px WebP/JPEG is typically 10–40 KB, so this leaves ample room while
 * staying far below the 1 MB Server Action body limit.
 */
export const MAX_AVATAR_DATA_URL_LENGTH = 300_000

/** Raster formats accepted for a stored avatar (no SVG: it can carry script). */
const AVATAR_DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/

export function isAvatarDataUrl(value: string): boolean {
  return AVATAR_DATA_URL.test(value)
}

export type AvatarValidation = 'ok' | 'too-large' | 'invalid'

/** Check a data URL the client sent as the new avatar. */
export function validateAvatarDataUrl(value: string): AvatarValidation {
  if (value.length > MAX_AVATAR_DATA_URL_LENGTH) return 'too-large'
  return isAvatarDataUrl(value) ? 'ok' : 'invalid'
}

/** Split a stored avatar data URL into its MIME type and base64 payload. */
export function parseAvatarDataUrl(
  value: string
): { mimeType: string; base64: string } | null {
  const match = AVATAR_DATA_URL.exec(value)
  return match ? { mimeType: `image/${match[1]}`, base64: match[2] } : null
}

/** Centered square crop of a width × height image. */
export function computeCenterSquareCrop(
  width: number,
  height: number
): { sx: number; sy: number; size: number } {
  const size = Math.min(width, height)
  return {
    sx: Math.round((width - size) / 2),
    sy: Math.round((height - size) / 2),
    size,
  }
}

/** Path of the route that serves the signed-in user's stored avatar. */
export const AVATAR_ROUTE = '/api/user/avatar'

/**
 * The avatar URL to keep in the session token. A stored data URL would
 * travel in the session cookie on every request, so the token gets a short
 * URL of the avatar route instead, versioned by the user's updatedAt so a new
 * upload is not served from the browser cache. Other values (an OAuth
 * provider's https URL, or null) are kept as they are.
 */
export function avatarSessionUrl(
  image: string | null | undefined,
  updatedAt: Date
): string | null {
  if (!image) return null
  if (image.startsWith('data:')) return `${AVATAR_ROUTE}?v=${updatedAt.getTime()}`
  return image
}
