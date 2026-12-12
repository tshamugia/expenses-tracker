'use server'

/**
 * Server Actions for the "Claude activity" log in Settings (Phase 5).
 * BUSINESS LOGIC LAYER — the user always comes from the session; a page
 * number is the only client input.
 */

import { auth } from '@/auth'
import { listActivityForUser } from '@/lib/services/mcp-audit'
import type { ActivityPage } from '@/types/mcp-types'
import type { ActionResult } from '@/types/settings-types'

/** One page (1-based, 20 rows) of the current user's Claude activity, newest first. */
export async function listClaudeActivity(page: number = 1): Promise<ActionResult<ActivityPage>> {
  try {
    const session = await auth()
    if (!session?.user?.id) return { success: false, error: 'Unauthorized' }

    const safePage = Number.isInteger(page) && page > 0 && page <= 10_000 ? page : 1
    const data = await listActivityForUser(session.user.id, { page: safePage })
    return { success: true, data }
  } catch (error) {
    console.error('Error in listClaudeActivity:', error)
    return { success: false, error: 'Failed to load activity' }
  }
}
