import type en from '@/messages/en.json'
import type { Outcome } from '@/lib/services/outcome'
import { getServerTranslator } from './server-translator'

/**
 * User-facing messages returned by Server Actions (toast titles and
 * descriptions). Actions return them already translated into the request
 * locale, so the UI can show `result.error` as is. Pure validators and
 * services shared with the MCP tools keep their English text and expose a
 * `code` (one of these keys) that the action boundary translates.
 */
export type ActionMessageKey = keyof (typeof en)['ActionMessages']

type Values = Record<string, string | number>

/** Translate one message into the request locale (English outside a request). */
export async function actionMessage(key: ActionMessageKey, values?: Values): Promise<string> {
  const t = await getServerTranslator('ActionMessages')
  return t(key, values)
}

/** A failed action result whose `error` is translated. */
export async function actionFailure(
  key: ActionMessageKey,
  values?: Values
): Promise<{ success: false; error: string }> {
  return { success: false, error: await actionMessage(key, values) }
}

/**
 * Map a service outcome onto the Server Action result shape, translating the
 * error when the service attached a message code. Errors without a code are
 * passed through unchanged.
 */
export async function toLocalizedActionResult<T>(
  outcome: Outcome<T>
): Promise<{ success: true; data: T } | { success: false; error: string }> {
  if (outcome.ok) return { success: true, data: outcome.data }
  return {
    success: false,
    error: outcome.code ? await actionMessage(outcome.code, outcome.values) : outcome.error,
  }
}

/**
 * Localize a result that already has the Server Action shape (services such
 * as expense-service return it directly): a failure that carries a `code` gets
 * its `error` translated. `code`/`values` are dropped, so the client sees the
 * same `{ success, data, error }` shape as before.
 */
export async function localizeActionResult<
  R extends { success: boolean; error?: string; code?: ActionMessageKey; values?: Values },
>(result: R): Promise<Omit<R, 'code' | 'values'>> {
  const { code, values, ...rest } = result
  if (!rest.success && code) return { ...rest, error: await actionMessage(code, values) }
  return rest
}
