'use server'

/**
 * Server Actions for Expenses
 * BUSINESS LOGIC LAYER — orchestration only (auth → service).
 *
 * Every Server Action is a public POST endpoint, so the user is always taken
 * from the session and never from an argument. The userId-first logic lives in
 * lib/services/expense-service.ts and is shared with the MCP tools.
 */

import { auth } from '@/auth'
import {
  createExpenseForUser,
  deleteExpenseForUser,
  getExpensesForUser,
  markExpensePaidForUser,
  skipExpensePaymentForUser,
  updateExpenseForUser,
  type ActionResult,
  type CreateExpenseInput,
  type UpdateExpenseInput,
} from '@/lib/services/expense-service'
import type {
  SerializedExpenseWithPayments,
  SerializedExpenseWithRelations,
} from '@/types/expense-types'

export type { ActionResult, CreateExpenseInput, UpdateExpenseInput }

const UNAUTHORIZED = { success: false as const, error: 'Unauthorized' }

async function sessionUserId(): Promise<string | null> {
  const session = await auth()
  return session?.user?.id ?? null
}

export async function createExpense(
  input: CreateExpenseInput
): Promise<ActionResult<SerializedExpenseWithPayments>> {
  const userId = await sessionUserId()
  if (!userId) return UNAUTHORIZED
  return createExpenseForUser(userId, input)
}

export async function updateExpense(
  id: string,
  input: UpdateExpenseInput
): Promise<ActionResult<SerializedExpenseWithPayments>> {
  const userId = await sessionUserId()
  if (!userId) return UNAUTHORIZED
  return updateExpenseForUser(userId, id, input)
}

export async function deleteExpense(id: string): Promise<ActionResult<void>> {
  const userId = await sessionUserId()
  if (!userId) return UNAUTHORIZED
  return deleteExpenseForUser(userId, id)
}

export async function markExpensePaid(
  expenseId: string
): Promise<ActionResult<SerializedExpenseWithPayments>> {
  const userId = await sessionUserId()
  if (!userId) return UNAUTHORIZED
  return markExpensePaidForUser(userId, expenseId)
}

/** Skip the current occurrence of a recurring bill (no ledger entry). */
export async function skipExpensePayment(
  expenseId: string
): Promise<ActionResult<SerializedExpenseWithPayments>> {
  const userId = await sessionUserId()
  if (!userId) return UNAUTHORIZED
  return skipExpensePaymentForUser(userId, expenseId)
}

export async function getExpenses(): Promise<
  ActionResult<SerializedExpenseWithRelations[]>
> {
  const userId = await sessionUserId()
  if (!userId) return UNAUTHORIZED
  return getExpensesForUser(userId)
}
