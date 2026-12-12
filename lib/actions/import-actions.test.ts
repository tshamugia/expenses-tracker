import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockSvc } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockSvc: {
    previewStatementForUser: vi.fn(),
    importStatementForUser: vi.fn(),
    getImportHistoryForUser: vi.fn(),
    getImportBatchForUser: vi.fn(),
    reviewImportRowForUser: vi.fn(),
    undoImportBatchForUser: vi.fn(),
    recategorizeImportRowForUser: vi.fn(),
    getCategoryRulesForUser: vi.fn(),
    updateCategoryRuleForUser: vi.fn(),
    deleteCategoryRuleForUser: vi.fn(),
  },
}))

vi.mock('@/auth', () => ({ auth: mockAuth }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/services/import-service', () => mockSvc)

import {
  deleteCategoryRule,
  getCategoryRules,
  getImportBatch,
  getImportHistory,
  importStatement,
  previewStatement,
  recategorizeImportRow,
  reviewImportRow,
  undoImportBatch,
  updateCategoryRule,
} from './import-actions'

const ME = 'user-me'

function upload(extra: Record<string, string> = {}): FormData {
  const form = new FormData()
  form.set('file', new File(['Date,Text,Amount\n01.11.2026,x,-1'], 'nov.csv', { type: 'text/csv' }))
  for (const [k, v] of Object.entries(extra)) form.set(k, v)
  return form
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuth.mockResolvedValue({ user: { id: ME } })
  for (const fn of Object.values(mockSvc)) fn.mockResolvedValue({ ok: true, data: {} })
  mockSvc.getImportHistoryForUser.mockResolvedValue([])
  mockSvc.getCategoryRulesForUser.mockResolvedValue([])
})

describe('import Server Actions', () => {
  it('reject unauthenticated calls without touching the service', async () => {
    mockAuth.mockResolvedValue(null)
    const results = await Promise.all([
      previewStatement(upload()),
      importStatement(upload()),
      getImportHistory(),
      getImportBatch('b1'),
      reviewImportRow('r1', { action: 'ignore' }),
      undoImportBatch('b1'),
      recategorizeImportRow('r1', { categoryId: 'c1' }),
      getCategoryRules(),
      updateCategoryRule('rule-1', { pattern: 'X' }),
      deleteCategoryRule('rule-1'),
    ])
    for (const r of results) expect(r).toEqual({ success: false, error: 'Unauthorized' })
    for (const fn of Object.values(mockSvc)) expect(fn).not.toHaveBeenCalled()
  })

  it('previewStatement passes the session user and the file bytes', async () => {
    await previewStatement(upload({ userId: 'user-other' }))
    const [userId, name, bytes] = mockSvc.previewStatementForUser.mock.calls[0]
    expect(userId).toBe(ME)
    expect(name).toBe('nov.csv')
    expect(new TextDecoder().decode(bytes)).toContain('Date,Text,Amount')
  })

  it('importStatement parses the mapping JSON and the currency', async () => {
    const mapping = { date: 0, description: 1, amount: 2 }
    await importStatement(upload({ mapping: JSON.stringify(mapping), currency: 'USD', bank: 'CSV' }))
    expect(mockSvc.importStatementForUser).toHaveBeenCalledWith(ME, expect.objectContaining({
      fileName: 'nov.csv',
      mapping,
      currency: 'USD',
      bank: 'CSV',
    }))
  })

  it('importStatement rejects a missing file and malformed mapping', async () => {
    expect(await importStatement(new FormData())).toEqual({ success: false, error: 'Choose a file' })
    expect(await importStatement(upload({ mapping: '{nope' }))).toEqual({ success: false, error: 'Invalid column mapping' })
    expect(mockSvc.importStatementForUser).not.toHaveBeenCalled()
  })

  it('review, batch and undo use the session user', async () => {
    await reviewImportRow('r1', { action: 'confirm', categoryId: 'c1', date: '2026-11-04T00:00:00.000Z' as unknown as Date })
    await getImportBatch('b1')
    await undoImportBatch('b1')
    expect(mockSvc.reviewImportRowForUser).toHaveBeenCalledWith(ME, 'r1', {
      action: 'confirm',
      categoryId: 'c1',
      date: new Date('2026-11-04T00:00:00.000Z'),
    })
    expect(mockSvc.getImportBatchForUser).toHaveBeenCalledWith(ME, 'b1')
    expect(mockSvc.undoImportBatchForUser).toHaveBeenCalledWith(ME, 'b1')
  })

  it('rule actions and re-categorise use the session user', async () => {
    await recategorizeImportRow('r1', { categoryId: 'c1', learnRule: { pattern: 'WOLT' } })
    await getCategoryRules()
    await updateCategoryRule('rule-1', { categoryId: 'c2' })
    await deleteCategoryRule('rule-1')
    expect(mockSvc.recategorizeImportRowForUser).toHaveBeenCalledWith(ME, 'r1', { categoryId: 'c1', learnRule: { pattern: 'WOLT' } })
    expect(mockSvc.getCategoryRulesForUser).toHaveBeenCalledWith(ME)
    expect(mockSvc.updateCategoryRuleForUser).toHaveBeenCalledWith(ME, 'rule-1', { categoryId: 'c2' })
    expect(mockSvc.deleteCategoryRuleForUser).toHaveBeenCalledWith(ME, 'rule-1')
  })

  it('map service failures onto the action result', async () => {
    mockSvc.undoImportBatchForUser.mockResolvedValue({ ok: false, error: 'Import not found or access denied' })
    expect(await undoImportBatch('b1')).toEqual({ success: false, error: 'Import not found or access denied' })
  })
})
