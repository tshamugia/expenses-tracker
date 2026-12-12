/**
 * Account security helpers shared by the password and email flows.
 * Server-only: imported by Server Actions, never by client components.
 */

import type { Prisma } from '@prisma/client'
import prisma from '@/lib/db/prisma'

/**
 * Store a new password hash and end every other way into the account:
 * - stamps `passwordChangedAt`, so JWT sessions signed in before now are
 *   rejected by the jwt callback in auth.ts;
 * - revokes the user's MCP access tokens (personal and OAuth), their OAuth
 *   grants (refresh tokens) and any authorization codes not yet redeemed.
 *
 * The caller re-signs-in the current device afterwards if it should stay
 * signed in.
 */
export async function applyPasswordChange(
  userId: string,
  data: { password: string } & Omit<Prisma.UserUpdateInput, 'password' | 'passwordChangedAt'>,
  now: Date = new Date()
): Promise<void> {
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { ...data, passwordChangedAt: now },
    }),
    prisma.mcpAccessToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.mcpOAuthGrant.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.mcpOAuthAuthorizationCode.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: now },
    }),
  ])
}

/**
 * True when a session signed in at `sessionPasswordChangedAt` (the value the
 * token carried at sign-in, epoch ms; missing on older tokens) predates the
 * account's last password change.
 */
export function isSessionStale(
  sessionPasswordChangedAt: number | null | undefined,
  passwordChangedAt: Date | null | undefined
): boolean {
  return (sessionPasswordChangedAt ?? 0) < (passwordChangedAt?.getTime() ?? 0)
}
