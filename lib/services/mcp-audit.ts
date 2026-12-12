/**
 * Audit log for MCP (Claude) writes — Phase 5 safety layer.
 *
 * Every write tool call is recorded with who made it (user + token id + the
 * token / connected-app name), which tool, a redacted summary of the input and
 * the outcome. Secrets never reach the table: tokens are referenced by id only,
 * and input keys that can carry sensitive values (card numbers, tokens,
 * passwords, …) are replaced with "[redacted]" before anything is stored.
 *
 * Writing the log must never break the tool call it describes, so
 * recordMcpAudit swallows (and logs) its own failures.
 */

import type { Prisma } from '@prisma/client'
import prisma from '@/lib/db/prisma'
import type { ActivityPage } from '@/types/mcp-types'

export type { ActivityItem, ActivityPage } from '@/types/mcp-types'

export const AUDIT_ACTORS = ['CLAUDE', 'USER'] as const
export type AuditActor = (typeof AUDIT_ACTORS)[number]

export const AUDIT_RESULTS = ['SUCCESS', 'REJECTED', 'PENDING_CONFIRMATION', 'ERROR'] as const
export type AuditResult = (typeof AUDIT_RESULTS)[number]

/** Input keys whose values are never stored (matched case-insensitively). */
const SENSITIVE_KEY = /card.?number|cvv|cvc|password|secret|token|pepper|authorization|cookie|iban|account.?number/i

const REDACTED = '[redacted]'
const MAX_STRING = 200
const MAX_ARRAY = 20
const MAX_DEPTH = 3
const MAX_MESSAGE = 300

type JsonSafe = string | number | boolean | null | JsonSafe[] | { [key: string]: JsonSafe }

/**
 * A JSON-safe, redacted, size-capped copy of a tool's input. Strings are cut at
 * 200 characters, arrays at 20 items, nesting at 3 levels; Dates become ISO
 * strings; functions / symbols / undefined are dropped.
 */
export function summarizeInput(input: unknown, depth = 0): JsonSafe {
  if (input === null || input === undefined) return null
  if (typeof input === 'string') return input.length > MAX_STRING ? `${input.slice(0, MAX_STRING)}…` : input
  if (typeof input === 'number') return Number.isFinite(input) ? input : null
  if (typeof input === 'boolean') return input
  if (typeof input === 'bigint') return input.toString()
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : input.toISOString()
  if (depth >= MAX_DEPTH) return '[…]'
  if (Array.isArray(input)) {
    const items = input.slice(0, MAX_ARRAY).map((v) => summarizeInput(v, depth + 1))
    if (input.length > MAX_ARRAY) items.push(`… +${input.length - MAX_ARRAY} more`)
    return items
  }
  if (typeof input === 'object') {
    const out: Record<string, JsonSafe> = {}
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (value === undefined || typeof value === 'function' || typeof value === 'symbol') continue
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : summarizeInput(value, depth + 1)
    }
    return out
  }
  return null
}

export interface RecordMcpAuditInput {
  userId: string
  action: string
  actor?: AuditActor
  tokenId?: string | null
  clientName?: string | null
  input?: unknown
  result: AuditResult
  message?: string | null
}

/** Persist one audit row. Never throws — a logging failure must not fail the call. */
export async function recordMcpAudit(entry: RecordMcpAuditInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: entry.userId,
        actor: entry.actor ?? 'CLAUDE',
        action: entry.action,
        tokenId: entry.tokenId ?? null,
        clientName: entry.clientName ?? null,
        payload: (summarizeInput(entry.input ?? {}) ?? {}) as Prisma.InputJsonValue,
        result: entry.result,
        message: entry.message ? entry.message.slice(0, MAX_MESSAGE) : null,
      },
    })
  } catch (error) {
    console.error('Failed to write MCP audit log:', error)
  }
}

export const ACTIVITY_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 50

/** One page (1-based) of a user's audit log, newest first. */
export async function listActivityForUser(
  userId: string,
  options: { page?: number; pageSize?: number } = {}
): Promise<ActivityPage> {
  const page = Number.isInteger(options.page) && (options.page as number) > 0 ? (options.page as number) : 1
  const requested = options.pageSize ?? ACTIVITY_PAGE_SIZE
  const pageSize = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), MAX_PAGE_SIZE) : ACTIVITY_PAGE_SIZE

  const where = { userId }
  const [total, items] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        actor: true,
        action: true,
        clientName: true,
        payload: true,
        result: true,
        message: true,
        createdAt: true,
      },
    }),
  ])

  return { items, page, pageSize, total, hasMore: page * pageSize < total }
}
