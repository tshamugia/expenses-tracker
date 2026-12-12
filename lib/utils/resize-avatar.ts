/**
 * Browser-only: turn a picked photo into a small square avatar data URL.
 * Center-crops to a square, scales to AVATAR_SIZE_PX and encodes as WebP,
 * or JPEG where the browser cannot encode WebP.
 */

import { AVATAR_SIZE_PX, computeCenterSquareCrop } from './avatar'

const WEBP_QUALITY = 0.85
const JPEG_QUALITY = 0.85

/** Encode a canvas, preferring WebP and falling back to JPEG. */
export function encodeAvatarCanvas(canvas: HTMLCanvasElement): string {
  const webp = canvas.toDataURL('image/webp', WEBP_QUALITY)
  if (webp.startsWith('data:image/webp')) return webp
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY)
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Unreadable image'))
    }
    img.src = url
  })
}

/** Rejects when the browser cannot decode the file (e.g. HEIC in most browsers). */
export async function resizeAvatarFile(
  file: File,
  size: number = AVATAR_SIZE_PX
): Promise<string> {
  const img = await loadImage(file)
  const width = img.naturalWidth || img.width
  const height = img.naturalHeight || img.height
  if (!width || !height) throw new Error('Unreadable image')

  const crop = computeCenterSquareCrop(width, height)
  const edge = Math.min(size, crop.size) // never upscale a tiny picture
  const canvas = document.createElement('canvas')
  canvas.width = edge
  canvas.height = edge
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas not available')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, crop.sx, crop.sy, crop.size, crop.size, 0, 0, edge, edge)
  return encodeAvatarCanvas(canvas)
}
