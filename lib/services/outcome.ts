/**
 * Shared result shape for userId-first services (no session, no revalidation).
 * Server Actions and MCP tools both consume it: actions map it onto their
 * `{ success, data, error }` result, MCP tools throw on `ok: false` so the
 * guard turns it into an `isError` result.
 */

import type { ActionMessageKey } from '@/i18n/action-messages'

/**
 * `error` is English (what the MCP tools return). `code` optionally names the
 * matching ActionMessages key so Server Actions can show it in the user's
 * language (see toLocalizedActionResult).
 */
export type Outcome<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: ActionMessageKey; values?: Record<string, string | number> }

export function ok<T>(data: T): Outcome<T> {
  return { ok: true, data }
}

export function fail(
  error: string,
  code?: ActionMessageKey,
  values?: Record<string, string | number>
): Failure {
  return code ? { ok: false, error, code, ...(values ? { values } : {}) } : { ok: false, error }
}

export interface ActionResultShape<T> {
  success: boolean
  data?: T
  error?: string
}

/** Map a service outcome onto the Server Action result shape. */
export function toActionResult<T>(outcome: Outcome<T>): ActionResultShape<T> {
  return outcome.ok ? { success: true, data: outcome.data } : { success: false, error: outcome.error }
}

/**
 * An expected business-rule rejection (validation, ownership, state) — not a
 * bug. `code` optionally names the ActionMessages key, like `fail()`.
 */
export class OutcomeError extends Error {
  constructor(
    message: string,
    readonly code?: ActionMessageKey,
    readonly values?: Record<string, string | number>
  ) {
    super(message)
    this.name = 'OutcomeError'
  }
}

/** The failure half of an Outcome (a validator's result). */
export type Failure = Extract<Outcome<never>, { ok: false }>

/** Unwrap an outcome for MCP tools: the data, or a thrown OutcomeError. */
export function unwrap<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new OutcomeError(outcome.error, outcome.code, outcome.values)
  return outcome.data
}
