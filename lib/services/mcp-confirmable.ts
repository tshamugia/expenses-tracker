/**
 * MCP write tools that can need the user's confirmation (Phase 5 safety layer,
 * docs/phases/phase-5-claude-mcp.md §4 5B):
 *
 * | Tool                 | Runs directly                         | Otherwise          |
 * |----------------------|---------------------------------------|--------------------|
 * | `add_transaction`    | expense ≤ 100 GEL (converted at NBG)  | PendingAction      |
 * | `contribute_to_goal` | never                                 | always PendingAction |
 * | `apply_prepayment`   | never                                 | always PendingAction |
 *
 * Each entry holds the tool's input schema, the confirmation rule and the
 * runner. The MCP tool and the in-app confirmation both call the same runner
 * (and through it the same userId-first service), so a confirmed proposal
 * does exactly what the tool would have done. The stored input is re-validated
 * against the schema before it runs.
 */

import { z } from 'zod'
import * as data from '@/lib/services/mcp-data'
import { getMainCurrencyRates } from '@/lib/services/currency'
import { OutcomeError, unwrap } from '@/lib/services/outcome'

/** Proposals expire this long after they were created (spec: 15 minutes). */
export const PENDING_ACTION_TTL_MS = 15 * 60 * 1000

/** Expenses up to this many GEL are low-risk and written directly (spec: ≤100₾). */
export const DIRECT_EXPENSE_LIMIT_GEL = 100

const CURRENCY = z.enum(['GEL', 'USD', 'EUR'])
const ISO_DATE = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Expected an ISO-8601 date')
const UUID = z.string().uuid()
const MONEY = z.number().positive()
const DESCRIPTION = z.string().trim().max(500)

const toDate = (s: string | undefined): Date | undefined => (s ? new Date(s) : undefined)

export const ADD_TRANSACTION_INPUT = z.object({
  amount: MONEY,
  currency: CURRENCY.optional().describe('Default GEL'),
  categoryId: UUID.optional(),
  categoryName: z.string().trim().min(1).max(60).optional(),
  description: DESCRIPTION.optional(),
  date: ISO_DATE.optional().describe('Default: now'),
})

export const CONTRIBUTE_TO_GOAL_INPUT = z.object({ goalId: UUID, amount: MONEY, date: ISO_DATE.optional() })

export const APPLY_PREPAYMENT_INPUT = z.object({
  debtId: UUID,
  type: z.enum(['extra_monthly', 'lump_sum']),
  amount: MONEY,
})

/**
 * GEL value of an amount, or null when the rate is unknown. A missing rate
 * makes the caller ask for confirmation rather than guess.
 */
export async function amountInGel(amount: number, currency: 'GEL' | 'USD' | 'EUR'): Promise<number | null> {
  if (currency === 'GEL') return amount
  const rates = await getMainCurrencyRates()
  const rate = currency === 'USD' ? rates.usd : rates.eur
  return rate && rate.rate > 0 ? amount * rate.rate : null
}

/** True when a Quick-add expense is above the direct-write limit (or its size is unknown). */
export async function addTransactionNeedsConfirmation(input: z.infer<typeof ADD_TRANSACTION_INPUT>): Promise<boolean> {
  try {
    const gel = await amountInGel(input.amount, input.currency ?? 'GEL')
    return gel === null || gel > DIRECT_EXPENSE_LIMIT_GEL
  } catch (error) {
    console.error('Could not convert expense for the confirmation check:', error)
    return true
  }
}

interface ConfirmableDef<S extends z.ZodObject<z.ZodRawShape>> {
  schema: S
  needsConfirmation: (input: z.infer<S>) => boolean | Promise<boolean>
  run: (input: z.infer<S>, userId: string) => Promise<unknown>
}

const define = <S extends z.ZodObject<z.ZodRawShape>>(def: ConfirmableDef<S>) => def

export const CONFIRMABLE_TOOLS = {
  add_transaction: define({
    schema: ADD_TRANSACTION_INPUT,
    needsConfirmation: addTransactionNeedsConfirmation,
    run: async (input, userId) => unwrap(await data.mcpAddTransaction(userId, { ...input, date: toDate(input.date) })),
  }),
  contribute_to_goal: define({
    schema: CONTRIBUTE_TO_GOAL_INPUT,
    needsConfirmation: () => true,
    run: async ({ goalId, amount, date }, userId) =>
      unwrap(await data.mcpContributeToGoal(userId, goalId, { amount, date: toDate(date) })),
  }),
  apply_prepayment: define({
    schema: APPLY_PREPAYMENT_INPUT,
    needsConfirmation: () => true,
    run: async ({ debtId, type, amount }, userId) =>
      unwrap(await data.mcpApplyPrepayment(userId, debtId, { type, amount })),
  }),
}

export type ConfirmableTool = keyof typeof CONFIRMABLE_TOOLS

export function isConfirmableTool(name: string): name is ConfirmableTool {
  return Object.prototype.hasOwnProperty.call(CONFIRMABLE_TOOLS, name)
}

/**
 * Run a stored proposal for `userId`: re-validate the input, then call the
 * tool's runner. Throws OutcomeError for an unknown tool, invalid input or a
 * business-rule refusal from the service.
 */
export async function runConfirmableTool(tool: string, userId: string, payload: unknown): Promise<unknown> {
  if (!isConfirmableTool(tool)) throw new OutcomeError(`Unknown action: ${tool}`)
  const def = CONFIRMABLE_TOOLS[tool] as ConfirmableDef<z.ZodObject<z.ZodRawShape>>
  const parsed = def.schema.safeParse(payload)
  if (!parsed.success) throw new OutcomeError('The proposal is no longer valid')
  return def.run(parsed.data, userId)
}
