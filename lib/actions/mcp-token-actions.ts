'use server'

/**
 * Server Actions for MCP personal access tokens (Settings → MCP access).
 * BUSINESS LOGIC LAYER — auth → validate → mcp-auth service → revalidate.
 * The raw token is returned exactly once from createMcpToken.
 */

import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import prisma from '@/lib/db/prisma'
import { actionFailure } from '@/i18n/action-messages'
import { issueToken, normalizeScopes } from '@/lib/services/mcp-auth'
import type { ActionResult } from '@/types/settings-types'
import type {
  CreateMcpTokenInput,
  CreatedMcpToken,
  McpTokenListItem,
} from '@/types/mcp-types'

const MAX_NAME_LENGTH = 60
const MAX_ACTIVE_TOKENS = 10
const MAX_EXPIRY_DAYS = 365 * 5
const DAY_MS = 24 * 60 * 60 * 1000

const listSelect = {
  id: true,
  name: true,
  lastFour: true,
  scopes: true,
  lastUsedAt: true,
  expiresAt: true,
  createdAt: true,
} as const

/**
 * Active (not revoked) personal access tokens of the current user, newest
 * first. OAuth-issued tokens (grantId set) are managed as connected apps.
 */
export async function listMcpTokens(): Promise<ActionResult<McpTokenListItem[]>> {
  try {
    const session = await auth()
    if (!session?.user?.id) return await actionFailure('unauthorized')

    const tokens = await prisma.mcpAccessToken.findMany({
      where: { userId: session.user.id, revokedAt: null, grantId: null },
      select: listSelect,
      orderBy: { createdAt: 'desc' },
    })
    return { success: true, data: tokens }
  } catch (error) {
    console.error('Error in listMcpTokens:', error)
    return await actionFailure('tokensLoadFailed')
  }
}

/** Create a token; the raw secret in the result is shown to the user once. */
export async function createMcpToken(input: CreateMcpTokenInput): Promise<ActionResult<CreatedMcpToken>> {
  try {
    const session = await auth()
    if (!session?.user?.id) return await actionFailure('unauthorized')
    const userId = session.user.id

    const name = input.name?.trim() ?? ''
    if (!name) return await actionFailure('tokenNameRequired')
    if (name.length > MAX_NAME_LENGTH) {
      return await actionFailure('tokenNameTooLong', { max: MAX_NAME_LENGTH })
    }

    let expiresAt: Date | null = null
    if (input.expiresInDays !== undefined && input.expiresInDays !== null) {
      const days = input.expiresInDays
      if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRY_DAYS) {
        return await actionFailure('tokenExpiryRange', { max: MAX_EXPIRY_DAYS })
      }
      expiresAt = new Date(Date.now() + days * DAY_MS)
    }

    const activeCount = await prisma.mcpAccessToken.count({ where: { userId, revokedAt: null, grantId: null } })
    if (activeCount >= MAX_ACTIVE_TOKENS) {
      return await actionFailure('tokenLimitReached', { max: MAX_ACTIVE_TOKENS })
    }

    const issued = await issueToken(userId, name, normalizeScopes(input.scopes ?? []), expiresAt)
    const item = await prisma.mcpAccessToken.findUniqueOrThrow({
      where: { id: issued.id },
      select: listSelect,
    })

    revalidatePath('/settings')
    return { success: true, data: { token: issued.raw, item } }
  } catch (error) {
    console.error('Error in createMcpToken:', error)
    return await actionFailure('tokenCreateFailed')
  }
}

/** Revoke one of the current user's tokens (idempotent; foreign ids are rejected). */
export async function revokeMcpToken(id: string): Promise<ActionResult<void>> {
  try {
    const session = await auth()
    if (!session?.user?.id) return await actionFailure('unauthorized')

    const token = await prisma.mcpAccessToken.findFirst({
      where: { id, userId: session.user.id },
      select: { id: true, revokedAt: true },
    })
    if (!token) return await actionFailure('tokenNotFound')

    if (!token.revokedAt) {
      await prisma.mcpAccessToken.update({ where: { id: token.id }, data: { revokedAt: new Date() } })
    }

    revalidatePath('/settings')
    return { success: true, data: undefined }
  } catch (error) {
    console.error('Error in revokeMcpToken:', error)
    return await actionFailure('tokenRevokeFailed')
  }
}
