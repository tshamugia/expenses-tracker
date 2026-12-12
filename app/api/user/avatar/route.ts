/**
 * Serves the signed-in user's avatar when it is stored as a data URL in
 * User.image, so the session token only carries this short URL (see
 * avatarSessionUrl) instead of the whole image.
 */

import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import prisma from '@/lib/db/prisma'
import { parseAvatarDataUrl } from '@/lib/utils/avatar'

export async function GET() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) {
    return new NextResponse(null, { status: 401 })
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { image: true },
  })
  const parsed = user?.image ? parseAvatarDataUrl(user.image) : null
  if (!parsed) {
    return new NextResponse(null, { status: 404 })
  }

  return new NextResponse(Buffer.from(parsed.base64, 'base64'), {
    status: 200,
    headers: {
      'Content-Type': parsed.mimeType,
      // The URL is versioned (?v=updatedAt), so a new upload gets a new URL
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
