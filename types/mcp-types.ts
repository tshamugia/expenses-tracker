/**
 * MCP (Model Context Protocol) server types — personal access tokens that
 * headless AI clients (Claude Desktop, Claude Code, Cursor, …) use to reach
 * the user's data through app/api/mcp.
 */

export const MCP_SCOPES = ['read', 'write'] as const
export type McpScope = (typeof MCP_SCOPES)[number]

/** Resolved identity behind a valid Bearer token. Never derived from tool input. */
export interface McpPrincipal {
  userId: string
  scopes: string[]
  tokenId: string
  /** Token name (PAT label or the OAuth client's name) — for the activity log only. */
  tokenName?: string
}

/** What the Settings UI shows for each token (never the raw secret). */
export interface McpTokenListItem {
  id: string
  name: string
  lastFour: string
  scopes: string[]
  lastUsedAt: Date | null
  expiresAt: Date | null
  createdAt: Date
}

export interface CreateMcpTokenInput {
  name: string
  scopes: McpScope[]
  /** Days until expiry; omitted/null = never expires. */
  expiresInDays?: number | null
}

/** Returned once at creation — `token` is the only time the raw secret is visible. */
export interface CreatedMcpToken {
  token: string
  item: McpTokenListItem
}

/** An OAuth connection ("connected app", e.g. Claude.ai) shown in Settings. */
export interface ConnectedAppItem {
  id: string
  clientName: string
  scopes: string[]
  lastUsedAt: Date | null
  createdAt: Date
}

/** One row of the "Claude activity" log (AuditLog) shown in Settings. */
export interface ActivityItem {
  id: string
  /** "CLAUDE" for MCP tool calls, "USER" for in-app decisions on Claude proposals. */
  actor: string
  /** MCP tool name, e.g. "add_transaction". */
  action: string
  clientName: string | null
  /** Redacted summary of the tool input. */
  payload: unknown
  result: string
  message: string | null
  createdAt: Date
}

/** A page (1-based) of the activity log, newest first. */
export interface ActivityPage {
  items: ActivityItem[]
  page: number
  pageSize: number
  total: number
  hasMore: boolean
}

/** A Claude write waiting for the user's confirmation (PendingAction), as Settings shows it. */
export interface PendingActionItem {
  id: string
  /** MCP tool name, e.g. "apply_prepayment". */
  action: string
  /** The validated tool input that will run on confirmation. */
  payload: unknown
  clientName: string | null
  /** Goal / debt / category name the action targets, when known. */
  subject: string | null
  /** Currency of the amount in the payload, when known. */
  currency: string | null
  expiresAt: Date
  createdAt: Date
}
