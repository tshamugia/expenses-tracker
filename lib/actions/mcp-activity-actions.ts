'use server'

/**
 * Server Actions for the "Claude activity" card in Settings (Phase 5): the
 * audit log of Claude's writes and the proposals waiting for confirmation.
 * BUSINESS LOGIC LAYER — the user always comes from the session; a page
 * number or a proposal id is the only client input.
 */

import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { listActivityForUser } from '@/lib/services/mcp-audit'
import {
  confirmPendingActionForUser,
  listPendingActionsForUser,
  rejectPendingActionForUser,
} from '@/lib/services/mcp-pending'
import type { ActivityPage, PendingActionItem } from '@/types/mcp-types'
import type { ActionResult } from '@/types/settings-types'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Pages whose data a confirmed Claude action can change. */
const AFFECTED_PATHS = ['/dashboard', '/expenses', '/goals', '/debts', '/plan', '/settings']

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

/** Claude's open proposals for the current user (expired ones are closed first). */
export async function listPendingClaudeActions(): Promise<ActionResult<PendingActionItem[]>> {
  try {
    const session = await auth()
    if (!session?.user?.id) return { success: false, error: 'Unauthorized' }
    return { success: true, data: await listPendingActionsForUser(session.user.id) }
  } catch (error) {
    console.error('Error in listPendingClaudeActions:', error)
    return { success: false, error: 'Failed to load proposals' }
  }
}

/** Confirm one of the current user's proposals; it runs once. */
export async function confirmPendingClaudeAction(id: string): Promise<ActionResult<{ action: string }>> {
  try {
    const session = await auth()
    if (!session?.user?.id) return { success: false, error: 'Unauthorized' }
    if (typeof id !== 'string' || !UUID_RE.test(id)) return { success: false, error: 'Proposal not found' }

    const outcome = await confirmPendingActionForUser(session.user.id, id)
    for (const path of AFFECTED_PATHS) revalidatePath(path)
    return outcome.ok
      ? { success: true, data: { action: outcome.data.action } }
      : { success: false, error: outcome.error }
  } catch (error) {
    console.error('Error in confirmPendingClaudeAction:', error)
    return { success: false, error: 'Failed to confirm the proposal' }
  }
}

/** Reject one of the current user's proposals; nothing is written. */
export async function rejectPendingClaudeAction(id: string): Promise<ActionResult<void>> {
  try {
    const session = await auth()
    if (!session?.user?.id) return { success: false, error: 'Unauthorized' }
    if (typeof id !== 'string' || !UUID_RE.test(id)) return { success: false, error: 'Proposal not found' }

    const outcome = await rejectPendingActionForUser(session.user.id, id)
    revalidatePath('/settings')
    return outcome.ok ? { success: true, data: undefined } : { success: false, error: outcome.error }
  } catch (error) {
    console.error('Error in rejectPendingClaudeAction:', error)
    return { success: false, error: 'Failed to reject the proposal' }
  }
}
