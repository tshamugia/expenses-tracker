import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockPrisma, mockSvc, mockGetLocale } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockGetLocale: vi.fn(),
  mockPrisma: {
    category: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  },
  mockSvc: {
    createCategoryForUser: vi.fn(),
    updateCategoryForUser: vi.fn(),
    deleteCategoryForUser: vi.fn(),
    serializeCategory: vi.fn((c: unknown) => c),
  },
}))

vi.mock('@/auth', () => ({ auth: mockAuth }))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/services/category-service', () => mockSvc)
vi.mock('@/lib/services/default-categories', () => ({ ensureDefaultCategories: vi.fn() }))
vi.mock('@/lib/services/spend-status-service', () => ({
  computeCategorySpendStatuses: vi.fn(),
}))
vi.mock('next-intl/server', () => ({ getLocale: mockGetLocale }))

import ka from '@/messages/ka.json'
import { fail } from '@/lib/services/outcome'

import {
  createCategory,
  deleteCategory,
  getCategoryById,
  getCategoryCount,
  getUserCategories,
  updateCategory,
} from './category-actions'

const ME = 'user-me'
const OK = { ok: true, data: { id: 'cat-1' } }

beforeEach(() => {
  vi.clearAllMocks()
  mockGetLocale.mockRejectedValue(new Error('No request scope'))
  mockAuth.mockResolvedValue({ user: { id: ME } })
  mockSvc.createCategoryForUser.mockResolvedValue(OK)
  mockSvc.updateCategoryForUser.mockResolvedValue(OK)
  mockSvc.deleteCategoryForUser.mockResolvedValue({ ok: true, data: undefined })
  mockPrisma.category.findMany.mockResolvedValue([])
  mockPrisma.category.findFirst.mockResolvedValue(null)
  mockPrisma.category.count.mockResolvedValue(0)
})

describe('category Server Actions take the user from the session', () => {
  it('createCategory ignores a userId smuggled into the input', async () => {
    await createCategory({ categoryName: 'Food', userId: 'user-other' } as never)
    expect(mockSvc.createCategoryForUser.mock.calls[0][0]).toBe(ME)
  })

  it('updateCategory and deleteCategory use the session user', async () => {
    await updateCategory('cat-1', { categoryName: 'Food' })
    await deleteCategory('cat-1')
    expect(mockSvc.updateCategoryForUser).toHaveBeenCalledWith(ME, 'cat-1', { categoryName: 'Food' })
    expect(mockSvc.deleteCategoryForUser).toHaveBeenCalledWith(ME, 'cat-1')
  })

  it('reads are scoped to the session user', async () => {
    await getUserCategories()
    await getCategoryById('cat-1')
    await getCategoryCount()
    expect(mockPrisma.category.findMany.mock.calls[0][0].where).toEqual({ userId: ME })
    expect(mockPrisma.category.findFirst.mock.calls[0][0].where).toEqual({ id: 'cat-1', userId: ME })
    expect(mockPrisma.category.count.mock.calls[0][0].where).toEqual({ userId: ME })
  })
})

describe('category Server Actions without a session', () => {
  beforeEach(() => mockAuth.mockResolvedValue(null))

  it('writes return Unauthorized and never reach the service', async () => {
    expect(await createCategory({ categoryName: 'Food' })).toEqual({ success: false, error: 'Unauthorized' })
    expect(await updateCategory('cat-1', { categoryName: 'Food' })).toEqual({ success: false, error: 'Unauthorized' })
    expect(await deleteCategory('cat-1')).toEqual({ success: false, error: 'Unauthorized' })
    expect(mockSvc.createCategoryForUser).not.toHaveBeenCalled()
    expect(mockSvc.updateCategoryForUser).not.toHaveBeenCalled()
    expect(mockSvc.deleteCategoryForUser).not.toHaveBeenCalled()
  })

  it('reads return nothing and never query the database', async () => {
    expect(await getUserCategories()).toEqual([])
    expect(await getCategoryById('cat-1')).toBeNull()
    expect(await getCategoryCount()).toBe(0)
    expect(mockPrisma.category.findMany).not.toHaveBeenCalled()
    expect(mockPrisma.category.findFirst).not.toHaveBeenCalled()
    expect(mockPrisma.category.count).not.toHaveBeenCalled()
  })
})

describe('category Server Actions return messages in the request locale', () => {
  it('translates a service rejection into Georgian', async () => {
    mockGetLocale.mockResolvedValue('ka')
    mockSvc.createCategoryForUser.mockResolvedValue(
      fail('A category with this name already exists', 'categoryExists')
    )
    expect(await createCategory({ categoryName: 'Food' })).toEqual({
      success: false,
      error: ka.ActionMessages.categoryExists,
    })
  })

  it('fills in values (the number of bills still using the category)', async () => {
    mockGetLocale.mockResolvedValue('ka')
    mockSvc.deleteCategoryForUser.mockResolvedValue(
      fail('Cannot delete category. 3 expense(s) are using this category.', 'categoryInUse', { count: 3 })
    )
    const result = await deleteCategory('cat-1')
    expect(result.success).toBe(false)
    expect(result.error).toBe(ka.ActionMessages.categoryInUse.replace('{count}', '3'))
  })

  it('keeps the English text identical for English users', async () => {
    mockSvc.deleteCategoryForUser.mockResolvedValue(
      fail(
        'Cannot delete category. 3 expense(s) are using this category. Please update or delete those expenses first.',
        'categoryInUse',
        { count: 3 }
      )
    )
    expect(await deleteCategory('cat-1')).toEqual({
      success: false,
      error:
        'Cannot delete category. 3 expense(s) are using this category. Please update or delete those expenses first.',
    })
  })

  it('returns the translated fallback instead of a raw exception message', async () => {
    mockGetLocale.mockResolvedValue('ka')
    mockSvc.updateCategoryForUser.mockRejectedValue(new Error('Prisma: connection lost'))
    expect(await updateCategory('cat-1', { categoryName: 'Food' })).toEqual({
      success: false,
      error: ka.ActionMessages.categoryUpdateFailed,
    })
  })
})
