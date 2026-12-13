'use server'

/**
 * Server Actions for bank statement import (Phase 6A).
 * Orchestration only: the user always comes from the session, the work is
 * in lib/services/import-service.ts.
 */

import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import {
  deleteCategoryRuleForUser,
  getCategoryRulesForUser,
  getImportBatchForUser,
  getImportHistoryForUser,
  importStatementForUser,
  previewStatementForUser,
  recategorizeImportRowForUser,
  reviewImportRowForUser,
  undoImportBatchForUser,
  updateCategoryRuleForUser,
} from '@/lib/services/import-service'
import {
  actionFailure,
  toLocalizedActionResult,
  type ActionMessageKey,
} from '@/i18n/action-messages'
import type { ActionResultShape } from '@/lib/services/outcome'
import type {
  CategoryRuleItem,
  ColumnMapping,
  ImportBatchDetail,
  ImportBatchListItem,
  ImportSummary,
  RecategorizeRowInput,
  ReviewRowInput,
  StatementPreview,
  UndoImportResult,
} from '@/types/import-types'


async function sessionUserId(): Promise<string | null> {
  const session = await auth()
  return session?.user?.id ?? null
}

/** Log an unexpected error and return the translated fallback message. */
async function fail(error: unknown, fallback: ActionMessageKey): Promise<ActionResultShape<never>> {
  console.error(fallback, error)
  return await actionFailure(fallback)
}

async function readUpload(formData: FormData): Promise<{ name: string; bytes: Uint8Array } | null> {
  const file = formData.get('file')
  if (!file || typeof file === 'string') return null
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
}

function revalidateImport(): void {
  revalidatePath('/import')
  revalidatePath('/expenses')
  revalidatePath('/income')
  revalidatePath('/dashboard')
  revalidatePath('/plan')
}

/** Read an uploaded file and suggest a column mapping (writes nothing). */
export async function previewStatement(
  formData: FormData
): Promise<ActionResultShape<StatementPreview>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    const upload = await readUpload(formData)
    if (!upload) return await actionFailure('chooseFile')
    return await toLocalizedActionResult(await previewStatementForUser(userId, upload.name, upload.bytes))
  } catch (error) {
    return await fail(error, 'statementReadFailed')
  }
}

/**
 * Import an uploaded statement. FormData: `file`, and either `bank` (a
 * preset id) or `mapping` (JSON ColumnMapping); optional `currency`.
 */
export async function importStatement(
  formData: FormData
): Promise<ActionResultShape<ImportSummary>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    const upload = await readUpload(formData)
    if (!upload) return await actionFailure('chooseFile')

    let mapping: ColumnMapping | null = null
    const rawMapping = formData.get('mapping')
    if (typeof rawMapping === 'string' && rawMapping) {
      try {
        mapping = JSON.parse(rawMapping) as ColumnMapping
      } catch {
        return await actionFailure('invalidColumnMapping')
      }
    }
    const bank = formData.get('bank')
    const currency = formData.get('currency')

    const outcome = await importStatementForUser(userId, {
      fileName: upload.name,
      bytes: upload.bytes,
      bank: typeof bank === 'string' ? bank : null,
      mapping,
      currency: typeof currency === 'string' ? currency : null,
    })
    if (outcome.ok) revalidateImport()
    return await toLocalizedActionResult(outcome)
  } catch (error) {
    return await fail(error, 'statementImportFailed')
  }
}

export async function getImportHistory(): Promise<ActionResultShape<ImportBatchListItem[]>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    return { success: true, data: await getImportHistoryForUser(userId) }
  } catch (error) {
    return await fail(error, 'importHistoryLoadFailed')
  }
}

export async function getImportBatch(id: string): Promise<ActionResultShape<ImportBatchDetail>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    return await toLocalizedActionResult(await getImportBatchForUser(userId, id))
  } catch (error) {
    return await fail(error, 'importLoadFailed')
  }
}

/** Confirm, link or ignore one row of the review queue. */
export async function reviewImportRow(
  rowId: string,
  input: ReviewRowInput
): Promise<ActionResultShape<{ transactionId: string | null }>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    const normalized: ReviewRowInput =
      input.action === 'confirm' && input.date !== undefined
        ? { ...input, date: new Date(input.date) }
        : input
    const outcome = await reviewImportRowForUser(userId, rowId, normalized)
    if (outcome.ok) revalidateImport()
    return await toLocalizedActionResult(outcome)
  } catch (error) {
    return await fail(error, 'importRowSaveFailed')
  }
}

/** Undo a whole import: its transactions are removed, the batch is deleted. */
export async function undoImportBatch(
  batchId: string
): Promise<ActionResultShape<UndoImportResult>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    const outcome = await undoImportBatchForUser(userId, batchId)
    if (outcome.ok) revalidateImport()
    return await toLocalizedActionResult(outcome)
  } catch (error) {
    return await fail(error, 'importUndoFailed')
  }
}

/** Change the category of an imported expense; optionally learn the correction. */
export async function recategorizeImportRow(
  rowId: string,
  input: RecategorizeRowInput
): Promise<ActionResultShape<void>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    const outcome = await recategorizeImportRowForUser(userId, rowId, input)
    if (outcome.ok) revalidateImport()
    return await toLocalizedActionResult(outcome)
  } catch (error) {
    return await fail(error, 'recategorizeFailed')
  }
}

export async function getCategoryRules(): Promise<ActionResultShape<CategoryRuleItem[]>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    return { success: true, data: await getCategoryRulesForUser(userId) }
  } catch (error) {
    return await fail(error, 'rulesLoadFailed')
  }
}

export async function updateCategoryRule(
  id: string,
  input: { pattern?: string; categoryId?: string }
): Promise<ActionResultShape<void>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    const outcome = await updateCategoryRuleForUser(userId, id, input)
    if (outcome.ok) revalidatePath('/import/rules')
    return await toLocalizedActionResult(outcome)
  } catch (error) {
    return await fail(error, 'ruleSaveFailed')
  }
}

export async function deleteCategoryRule(id: string): Promise<ActionResultShape<void>> {
  try {
    const userId = await sessionUserId()
    if (!userId) return await actionFailure('unauthorized')
    const outcome = await deleteCategoryRuleForUser(userId, id)
    if (outcome.ok) revalidatePath('/import/rules')
    return await toLocalizedActionResult(outcome)
  } catch (error) {
    return await fail(error, 'ruleDeleteFailed')
  }
}
