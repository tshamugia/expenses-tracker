/**
 * PendingAction — large MCP writes held for the user's confirmation in the app
 * (Phase 5 safety layer, docs/phases/phase-5-claude-mcp.md §4 5B).
 *
 * Flow: a write tool whose confirmation rule fires stores its validated input
 * here instead of writing (createPendingAction) and the user gets an in-app
 * notification. In Settings → Claude activity the user confirms or rejects it.
 * Confirming claims the row atomically (PENDING → CONFIRMED, only while it has
 * not expired), so the action runs at most once, through the same runner the
 * tool uses. Proposals expire 15 minutes after creation.
 *
 * userId-first and session-free; Server Actions in
 * lib/actions/mcp-activity-actions.ts resolve the user from the session.
 */

import type { Prisma } from '@prisma/client'
import prisma from '@/lib/db/prisma'
import { getServerTranslator } from '@/i18n/server-translator'
import { recordMcpAudit } from '@/lib/services/mcp-audit'
import { PENDING_ACTION_TTL_MS, runConfirmableTool } from '@/lib/services/mcp-confirmable'
import { OutcomeError, fail, ok, type Outcome } from '@/lib/services/outcome'
import type { PendingActionItem } from '@/types/mcp-types'

export const PENDING_STATUSES = ['PENDING', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'FAILED'] as const
export type PendingStatus = (typeof PENDING_STATUSES)[number]

const MAX_LISTED = 20
const MAX_MESSAGE = 300

export interface CreatePendingActionInput {
  userId: string
  action: string
  payload: unknown
  tokenId?: string | null
  clientName?: string | null
  now?: Date
}

/** Store a proposal and tell the user about it. Returns its id and expiry. */
export async function createPendingAction(
  input: CreatePendingActionInput
): Promise<{ id: string; expiresAt: Date }> {
  const now = input.now ?? new Date()
  const expiresAt = new Date(now.getTime() + PENDING_ACTION_TTL_MS)
  const row = await prisma.pendingAction.create({
    data: {
      userId: input.userId,
      action: input.action,
      payload: (input.payload ?? {}) as Prisma.InputJsonValue,
      tokenId: input.tokenId ?? null,
      clientName: input.clientName ?? null,
      expiresAt,
    },
    select: { id: true, expiresAt: true },
  })
  await notifyPendingAction(input.userId, row.id, input.clientName ?? null)
  return row
}

/** In-app notification pointing to the confirmation card. Never throws. */
async function notifyPendingAction(userId: string, pendingActionId: string, clientName: string | null) {
  try {
    const t = await getServerTranslator('ClaudeActivity')
    await prisma.notification.create({
      data: {
        userId,
        title: t('notificationTitle', { client: clientName ?? 'Claude' }),
        message: t('notificationMessage'),
        type: 'info',
        actionUrl: '/settings#claude-activity',
        metadata: JSON.stringify({ kind: 'mcp-pending-action', pendingActionId }),
      },
    })
  } catch (error) {
    console.error('Failed to notify about a pending Claude action:', error)
  }
}

/** Mark the user's overdue proposals EXPIRED. Returns how many changed. */
export async function expireStalePendingActions(userId: string, now: Date = new Date()): Promise<number> {
  const res = await prisma.pendingAction.updateMany({
    where: { userId, status: 'PENDING', expiresAt: { lte: now } },
    data: { status: 'EXPIRED', decidedAt: now },
  })
  return res.count
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

/** Open proposals of the user (newest first), with the goal / debt / category name resolved. */
export async function listPendingActionsForUser(
  userId: string,
  now: Date = new Date()
): Promise<PendingActionItem[]> {
  await expireStalePendingActions(userId, now)
  const rows = await prisma.pendingAction.findMany({
    where: { userId, status: 'PENDING', expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
    take: MAX_LISTED,
    select: { id: true, action: true, payload: true, clientName: true, expiresAt: true, createdAt: true },
  })
  if (rows.length === 0) return []

  const ids = (action: string, key: string) =>
    rows
      .filter((r) => r.action === action)
      .map((r) => asRecord(r.payload)[key])
      .filter((v): v is string => typeof v === 'string')

  const goalIds = ids('contribute_to_goal', 'goalId')
  const debtIds = ids('apply_prepayment', 'debtId')
  const categoryIds = ids('add_transaction', 'categoryId')
  const [goals, debts, categories] = await Promise.all([
    prisma.goal.findMany({ where: { userId, id: { in: goalIds } }, select: { id: true, name: true, currency: true } }),
    prisma.debt.findMany({ where: { userId, id: { in: debtIds } }, select: { id: true, name: true, currency: true } }),
    prisma.category.findMany({ where: { userId, id: { in: categoryIds } }, select: { id: true, categoryName: true } }),
  ])
  const goalById = new Map(goals.map((g) => [g.id, g]))
  const debtById = new Map(debts.map((d) => [d.id, d]))
  const categoryById = new Map(categories.map((c) => [c.id, c]))

  return rows.map((r) => {
    const p = asRecord(r.payload)
    let subject: string | null = null
    let currency: string | null = null
    if (r.action === 'contribute_to_goal') {
      const goal = goalById.get(String(p.goalId))
      subject = goal?.name ?? null
      currency = goal?.currency ?? null
    } else if (r.action === 'apply_prepayment') {
      const debt = debtById.get(String(p.debtId))
      subject = debt?.name ?? null
      currency = debt?.currency ?? null
    } else if (r.action === 'add_transaction') {
      subject =
        (typeof p.categoryName === 'string' ? p.categoryName : null) ??
        categoryById.get(String(p.categoryId))?.categoryName ??
        null
      currency = typeof p.currency === 'string' ? p.currency : 'GEL'
    }
    return { ...r, payload: r.payload as unknown, subject, currency }
  })
}

type Decided = { id: string; action: string; payload: unknown; tokenId: string | null; clientName: string | null }

async function loadOpen(
  userId: string,
  id: string,
  now: Date
): Promise<Outcome<Decided>> {
  const row = await prisma.pendingAction.findFirst({
    where: { id, userId },
    select: { id: true, action: true, payload: true, status: true, expiresAt: true, tokenId: true, clientName: true },
  })
  if (!row) return fail('Proposal not found')
  if (row.status === 'PENDING' && row.expiresAt.getTime() <= now.getTime()) {
    await prisma.pendingAction.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: { status: 'EXPIRED', decidedAt: now },
    })
    return fail('This proposal has expired')
  }
  if (row.status !== 'PENDING') return fail(`This proposal was already ${row.status.toLowerCase()}`)
  return ok({ id: row.id, action: row.action, payload: row.payload, tokenId: row.tokenId, clientName: row.clientName })
}

/** Atomically move PENDING (and not expired) → `status`. False if someone else got there first. */
async function claim(userId: string, id: string, status: PendingStatus, now: Date): Promise<boolean> {
  const res = await prisma.pendingAction.updateMany({
    where: { id, userId, status: 'PENDING', expiresAt: { gt: now } },
    data: { status, decidedAt: now },
  })
  return res.count === 1
}

/**
 * Confirm and run a proposal once. On a runner failure the row becomes FAILED
 * (with the reason) and nothing is retried.
 */
export async function confirmPendingActionForUser(
  userId: string,
  id: string,
  now: Date = new Date()
): Promise<Outcome<{ action: string; result: unknown }>> {
  const open = await loadOpen(userId, id, now)
  if (!open.ok) return open
  const row = open.data
  if (!(await claim(userId, row.id, 'CONFIRMED', now))) return fail('This proposal was already decided')

  const auditBase = {
    userId,
    actor: 'USER' as const,
    action: row.action,
    tokenId: row.tokenId,
    clientName: row.clientName,
    input: row.payload,
  }
  try {
    const result = await runConfirmableTool(row.action, userId, row.payload)
    await recordMcpAudit({ ...auditBase, result: 'SUCCESS' })
    return ok({ action: row.action, result })
  } catch (error) {
    const expected = error instanceof OutcomeError
    if (!expected) console.error('Confirmed Claude action failed:', error)
    const message = expected && error instanceof Error ? error.message : 'The action could not be completed'
    await prisma.pendingAction.update({
      where: { id: row.id },
      data: { status: 'FAILED', message: message.slice(0, MAX_MESSAGE) },
    })
    await recordMcpAudit({ ...auditBase, result: expected ? 'REJECTED' : 'ERROR', message })
    return fail(message)
  }
}

/** Reject a proposal; nothing is written. */
export async function rejectPendingActionForUser(
  userId: string,
  id: string,
  now: Date = new Date()
): Promise<Outcome<{ id: string }>> {
  const open = await loadOpen(userId, id, now)
  if (!open.ok) return open
  const row = open.data
  if (!(await claim(userId, row.id, 'REJECTED', now))) return fail('This proposal was already decided')
  await recordMcpAudit({
    userId,
    actor: 'USER',
    action: row.action,
    tokenId: row.tokenId,
    clientName: row.clientName,
    input: row.payload,
    result: 'REJECTED',
  })
  return ok({ id: row.id })
}
