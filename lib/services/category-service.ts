/**
 * Categories — userId-first business logic (no session, no revalidation).
 * Shared by the category Server Actions and the MCP tools.
 * A category has a name, a colour, a kind (FIXED / VARIABLE — decides whether
 * it is a mandatory line or a variable target in the monthly plan) and an
 * optional monthly soft limit.
 */

import prisma from '@/lib/db/prisma'
import { fail, ok, type Failure, type Outcome } from '@/lib/services/outcome'
import { getDefaultCurrency } from '@/lib/services/spend-status-service'
import type { Category } from '@prisma/client'
import type {
  CategoryKind,
  CreateCategoryInput,
  SerializedCategory,
  UpdateCategoryInput,
} from '@/types/category-types'

export const CATEGORY_KINDS: readonly CategoryKind[] = ['FIXED', 'VARIABLE']
export const MAX_CATEGORY_NAME_LENGTH = 50
export const DEFAULT_CATEGORY_COLOR = '#3b82f6'

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
const LIMIT_CURRENCIES = ['GEL', 'USD', 'EUR'] as const

/**
 * Convert Prisma Decimal monthlyLimit to number for client components.
 * `defaultCurrency` fills in the currency of a limit saved before limits
 * carried one (limitCurrency null = the user's default currency).
 */
export function serializeCategory(
  category: Category,
  defaultCurrency?: string
): SerializedCategory {
  const monthlyLimit = category.monthlyLimit === null ? null : Number(category.monthlyLimit)
  return {
    ...category,
    monthlyLimit,
    limitCurrency:
      monthlyLimit === null ? null : (category.limitCurrency ?? defaultCurrency ?? null),
  }
}

/**
 * Currency stored with a limit: the one given, else the user's default.
 * A cleared limit (null) clears its currency; undefined leaves both as they are.
 */
async function resolveLimitCurrency(
  userId: string,
  monthlyLimit: number | null | undefined,
  limitCurrency: string | undefined
): Promise<string | null | undefined> {
  if (monthlyLimit === undefined) return limitCurrency
  if (monthlyLimit === null) return null
  return limitCurrency ?? (await getDefaultCurrency(userId))
}

function validateName(raw: string): Outcome<string> {
  const name = raw.trim()
  if (!name) return fail('Category name is required', 'categoryNameRequired')
  if (name.length > MAX_CATEGORY_NAME_LENGTH) {
    return fail(
      `Category name must be less than ${MAX_CATEGORY_NAME_LENGTH} characters`,
      'categoryNameTooLong',
      { max: MAX_CATEGORY_NAME_LENGTH }
    )
  }
  return ok(name)
}

const CATEGORY_EXISTS = () => fail('A category with this name already exists', 'categoryExists')

function validateOptionalFields(input: {
  color?: string
  kind?: CategoryKind
  monthlyLimit?: number | null
  limitCurrency?: string
}): Failure | null {
  if (input.color !== undefined && !HEX_COLOR.test(input.color)) {
    return fail('Color must be a hex value like #3b82f6', 'categoryColorInvalid')
  }
  if (input.kind !== undefined && !CATEGORY_KINDS.includes(input.kind)) {
    return fail('Kind must be FIXED or VARIABLE', 'categoryKindInvalid')
  }
  if (
    input.monthlyLimit !== undefined &&
    input.monthlyLimit !== null &&
    (!Number.isFinite(input.monthlyLimit) || input.monthlyLimit <= 0)
  ) {
    return fail('Limit must be greater than zero', 'categoryLimitPositive')
  }
  if (
    input.limitCurrency !== undefined &&
    !(LIMIT_CURRENCIES as readonly string[]).includes(input.limitCurrency)
  ) {
    return fail('Unsupported currency', 'unsupportedCurrency')
  }
  return null
}

/** Create a category (name unique per user, case-insensitive). */
export async function createCategoryForUser(
  userId: string,
  input: Omit<CreateCategoryInput, 'userId'>
): Promise<Outcome<SerializedCategory>> {
  const named = validateName(input.categoryName)
  if (!named.ok) return named
  const fieldError = validateOptionalFields(input)
  if (fieldError) return fieldError

  const existing = await prisma.category.findFirst({
    where: { userId, categoryName: { equals: named.data, mode: 'insensitive' } },
  })
  if (existing) return CATEGORY_EXISTS()

  const monthlyLimit = input.monthlyLimit ?? null
  const category = await prisma.category.create({
    data: {
      userId,
      categoryName: named.data,
      color: input.color || DEFAULT_CATEGORY_COLOR,
      kind: input.kind ?? 'VARIABLE',
      monthlyLimit,
      limitCurrency: await resolveLimitCurrency(userId, monthlyLimit, input.limitCurrency),
    },
  })

  return ok(serializeCategory(category))
}

/** Update a category's name, colour, kind and/or monthly limit (null clears it). */
export async function updateCategoryForUser(
  userId: string,
  categoryId: string,
  input: UpdateCategoryInput
): Promise<Outcome<SerializedCategory>> {
  // SECURITY: verify ownership
  const existing = await prisma.category.findFirst({ where: { id: categoryId, userId } })
  if (!existing) {
    return fail('Category not found or you do not have permission to edit it', 'categoryEditNotFound')
  }

  let categoryName: string | undefined
  if (input.categoryName !== undefined) {
    const named = validateName(input.categoryName)
    if (!named.ok) return named
    categoryName = named.data

    // Check for duplicate name (excluding current category)
    const duplicate = await prisma.category.findFirst({
      where: {
        userId,
        categoryName: { equals: categoryName, mode: 'insensitive' },
        NOT: { id: categoryId },
      },
    })
    if (duplicate) return CATEGORY_EXISTS()
  }

  const fieldError = validateOptionalFields(input)
  if (fieldError) return fieldError
  if (input.limitCurrency !== undefined && input.monthlyLimit === undefined && existing.monthlyLimit === null) {
    return fail('Set a limit to give it a currency', 'limitCurrencyNeedsLimit')
  }

  const categoryUpdate = prisma.category.update({
    where: { id: categoryId },
    data: {
      categoryName,
      color: input.color,
      kind: input.kind,
      monthlyLimit: input.monthlyLimit,
      limitCurrency: await resolveLimitCurrency(userId, input.monthlyLimit, input.limitCurrency),
    },
  })

  // Fixed bills reference their category by name: a rename carries them
  // along, in the same transaction, so they stay in the category.
  const renamed = categoryName !== undefined && categoryName !== existing.categoryName
  const category = renamed
    ? (
        await prisma.$transaction([
          categoryUpdate,
          prisma.expense.updateMany({
            where: { userId, category: existing.categoryName },
            data: { category: categoryName },
          }),
        ])
      )[0]
    : await categoryUpdate

  return ok(serializeCategory(category))
}

/**
 * Delete a category. Refused while fixed bills (Expense) still use its name;
 * ledger transactions keep their history (categoryId is set to null).
 */
export async function deleteCategoryForUser(
  userId: string,
  categoryId: string
): Promise<Outcome<void>> {
  // SECURITY: verify ownership
  const category = await prisma.category.findFirst({ where: { id: categoryId, userId } })
  if (!category) {
    return fail('Category not found or you do not have permission to delete it', 'categoryDeleteNotFound')
  }

  const expensesWithCategory = await prisma.expense.count({
    where: { userId, category: category.categoryName },
  })
  if (expensesWithCategory > 0) {
    return fail(
      `Cannot delete category. ${expensesWithCategory} expense(s) are using this category. Please update or delete those expenses first.`,
      'categoryInUse',
      { count: expensesWithCategory }
    )
  }

  await prisma.category.delete({ where: { id: categoryId } })

  return ok(undefined)
}
