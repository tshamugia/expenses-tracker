import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, getDefaultCurrency } = vi.hoisted(() => {
  const mockPrisma = {
    transaction: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    importBatch: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), delete: vi.fn() },
    importRow: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      createMany: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    category: { findFirst: vi.fn(), findMany: vi.fn() },
    incomeSource: { findFirst: vi.fn(), findMany: vi.fn() },
    goalContribution: { count: vi.fn() },
    debtScheduleItem: { count: vi.fn() },
    $transaction: vi.fn(),
  }
  mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mockPrisma))
  return { mockPrisma, getDefaultCurrency: vi.fn() }
})

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('@/lib/services/spend-status-service', () => ({ getDefaultCurrency }))

import {
  getImportHistoryForUser,
  importStatementForUser,
  previewStatementForUser,
  reviewImportRowForUser,
  undoImportBatchForUser,
} from './import-service'

const USER = 'user-1'
const FILE = new Uint8Array(
  readFileSync(join(__dirname, 'statement-import', '__fixtures__', 'generic.csv'))
)
const MAPPING = { date: 0, description: 1, amount: 2, currency: 3, externalId: 4 }
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const decimal = (n: number) => ({ toString: () => String(n), valueOf: () => n })

beforeEach(() => {
  vi.clearAllMocks()
  getDefaultCurrency.mockResolvedValue('GEL')
  mockPrisma.transaction.findMany.mockResolvedValue([])
  mockPrisma.importRow.findMany.mockResolvedValue([])
  mockPrisma.importBatch.create.mockResolvedValue({ id: 'batch-1' })
  mockPrisma.importRow.count.mockResolvedValue(0)
  mockPrisma.goalContribution.count.mockResolvedValue(0)
  mockPrisma.debtScheduleItem.count.mockResolvedValue(0)
})

describe('previewStatementForUser', () => {
  it('returns the columns, a sample and a suggested mapping without writing', async () => {
    const r = await previewStatementForUser(USER, 'nov.csv', FILE)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data).toMatchObject({
      fileName: 'nov.csv',
      headers: ['Date', 'Description', 'Amount', 'Currency', 'Reference'],
      rowCount: 5,
      detectedBank: null,
      suggestedMapping: { date: 0, description: 1, amount: 2, currency: 3, externalId: 4 },
      defaultCurrency: 'GEL',
    })
    expect(r.data.sample).toHaveLength(5)
    expect(getDefaultCurrency).toHaveBeenCalledWith(USER)
    expect(mockPrisma.importBatch.create).not.toHaveBeenCalled()
  })

  it('reports an unreadable file as an error, not an exception', async () => {
    expect(await previewStatementForUser(USER, 'x.pdf', FILE)).toEqual({ ok: false, error: expect.stringMatching(/Upload a CSV or XLSX file/) })
  })
})

describe('importStatementForUser', () => {
  const input = { fileName: 'C:\\fakepath\\nov.csv', bytes: FILE, mapping: MAPPING }

  it('stores the batch and its rows in one transaction; nothing reaches the ledger yet', async () => {
    const r = await importStatementForUser(USER, input)

    expect(r).toEqual({
      ok: true,
      data: { batchId: 'batch-1', totalRows: 4, autoRows: 0, reviewRows: 4, duplicateRows: 0, skippedRows: 1 },
    })
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mockPrisma.importBatch.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER,
        bank: 'CSV',
        fileName: 'nov.csv',
        status: 'REVIEW_NEEDED',
        totalRows: 4,
        reviewRows: 4,
        duplicateRows: 0,
        skippedRows: 1,
      }),
    })
    const rows = mockPrisma.importRow.createMany.mock.calls[0][0].data
    expect(rows[0]).toEqual({
      batchId: 'batch-1',
      externalId: 'import:CSV:TX1001',
      date: day('2026-11-03'),
      amount: -45.2,
      currency: 'GEL',
      description: 'SHOP GOODWILL TBILISI',
      status: 'NEEDS_REVIEW',
      possibleDuplicateId: null,
    })
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
  })

  it('looks up known externalIds only among the user’s own transactions and imports', async () => {
    await importStatementForUser(USER, input)
    const ids = ['import:CSV:TX1001', 'import:CSV:TX1002', 'import:CSV:TX1003', 'import:CSV:TX1004']
    expect(mockPrisma.transaction.findMany).toHaveBeenCalledWith({
      where: { userId: USER, externalId: { in: ids } },
      select: { externalId: true },
    })
    expect(mockPrisma.importRow.findMany).toHaveBeenCalledWith({
      where: { externalId: { in: ids }, batch: { userId: USER } },
      select: { externalId: true },
    })
    // Manual-entry candidates: ±2 days around the statement, unlinked only
    expect(mockPrisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: USER,
          entrySource: { in: ['MANUAL', 'CLAUDE', 'AUTO'] },
          date: { gte: day('2026-11-01'), lte: day('2026-11-09') },
        }),
      })
    )
  })

  it('is idempotent: importing the same file again stores every row as DUPLICATE', async () => {
    mockPrisma.importRow.findMany.mockResolvedValue([
      { externalId: 'import:CSV:TX1001' },
      { externalId: 'import:CSV:TX1002' },
    ])
    mockPrisma.transaction.findMany.mockImplementation(async (args: { select: { externalId?: boolean } }) =>
      args.select.externalId ? [{ externalId: 'import:CSV:TX1003' }, { externalId: 'import:CSV:TX1004' }] : []
    )

    const r = await importStatementForUser(USER, input)

    expect(r).toMatchObject({ ok: true, data: { reviewRows: 0, duplicateRows: 4 } })
    expect(mockPrisma.importBatch.create.mock.calls[0][0].data.status).toBe('COMPLETED')
    const rows = mockPrisma.importRow.createMany.mock.calls[0][0].data
    expect(rows.every((row: { status: string }) => row.status === 'DUPLICATE')).toBe(true)
  })

  it('offers a matching manual entry for linking', async () => {
    mockPrisma.transaction.findMany.mockImplementation(async (args: { select: { externalId?: boolean } }) =>
      args.select.externalId
        ? []
        : [{ id: 'manual-1', type: 'EXPENSE', amount: decimal(8.5), currency: 'GEL', date: day('2026-11-04') }]
    )
    await importStatementForUser(USER, input)
    const rows = mockPrisma.importRow.createMany.mock.calls[0][0].data
    expect(rows[1]).toMatchObject({ description: 'COFFEE LAB, VAKE', status: 'NEEDS_REVIEW', possibleDuplicateId: 'manual-1' })
  })

  it('validates the mapping, the currency and the parsed result', async () => {
    expect(await importStatementForUser(USER, { ...input, mapping: null })).toMatchObject({ ok: false })
    expect(await importStatementForUser(USER, { ...input, mapping: { date: 0, description: 9, amount: 2 } })).toEqual({
      ok: false,
      error: 'Column out of range',
    })
    expect(await importStatementForUser(USER, { ...input, currency: 'BTC' })).toEqual({ ok: false, error: 'Unsupported currency' })
    expect(await importStatementForUser(USER, { ...input, bank: 'NOPE' })).toEqual({ ok: false, error: 'Unknown bank format' })
    // Description column mapped to an empty column → nothing readable
    expect(
      await importStatementForUser(USER, { ...input, mapping: { date: 0, description: 4, amount: 3 } })
    ).toMatchObject({ ok: false, error: expect.stringMatching(/No transactions/) })
    expect(mockPrisma.importBatch.create).not.toHaveBeenCalled()
  })
})

describe('importStatementForUser with a bank preset', () => {
  const TBC = new Uint8Array(
    readFileSync(join(__dirname, 'statement-import', '__fixtures__', 'tbc-synthetic.csv'))
  )

  it('preview names the detected preset and every preset’s mapping', async () => {
    const r = await previewStatementForUser(USER, 'tbc.csv', TBC)
    expect(r.ok && r.data.detectedBank).toBe('TBC')
    expect(r.ok && r.data.presets.map((p) => [p.id, p.verified, p.mapping !== null])).toEqual([
      ['TBC', false, true],
      ['BOG', false, false],
    ])
  })

  it('uses the preset mapping and namespaces bank ids by the preset', async () => {
    await importStatementForUser(USER, { fileName: 'tbc.csv', bytes: TBC, bank: 'TBC' })
    expect(mockPrisma.importBatch.create.mock.calls[0][0].data.bank).toBe('TBC')
    const rows = mockPrisma.importRow.createMany.mock.calls[0][0].data
    expect(rows.map((r: { externalId: string; amount: number }) => [r.externalId, r.amount])).toEqual([
      ['import:TBC:10001', -45.2],
      ['import:TBC:10002', 3200],
      ['import:TBC:10003', -22.4],
    ])
  })

  it('lets the user’s corrected mapping override the preset', async () => {
    // Pretend the user mapped the balance column as the transaction id
    await importStatementForUser(USER, {
      fileName: 'tbc.csv',
      bytes: TBC,
      bank: 'TBC',
      mapping: { date: 0, description: 1, debit: 2, credit: 3, externalId: 4 },
    })
    const rows = mockPrisma.importRow.createMany.mock.calls[0][0].data
    expect(rows[0].externalId).toBe('import:TBC:954.80')
  })
})

describe('getImportHistoryForUser', () => {
  it('lists the user’s batches with pending and imported counts', async () => {
    mockPrisma.importBatch.findMany.mockResolvedValue([
      { id: 'b1', bank: 'CSV', fileName: 'a.csv', status: 'REVIEW_NEEDED', createdAt: day('2026-12-01'), totalRows: 5, autoRows: 0, duplicateRows: 1, skippedRows: 0 },
    ])
    mockPrisma.importRow.groupBy.mockResolvedValue([
      { batchId: 'b1', status: 'NEEDS_REVIEW', _count: { _all: 2 } },
      { batchId: 'b1', status: 'CONFIRMED', _count: { _all: 2 } },
      { batchId: 'b1', status: 'DUPLICATE', _count: { _all: 1 } },
    ])
    const list = await getImportHistoryForUser(USER)
    expect(mockPrisma.importBatch.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: USER } }))
    expect(list[0]).toMatchObject({ id: 'b1', pendingRows: 2, importedRows: 2 })
  })
})

describe('reviewImportRowForUser', () => {
  const expenseRow = {
    id: 'row-1',
    batchId: 'batch-1',
    externalId: 'import:CSV:TX1001',
    date: day('2026-11-03'),
    amount: decimal(-45.2),
    currency: 'GEL',
    description: 'SHOP GOODWILL TBILISI',
    status: 'NEEDS_REVIEW',
  }

  beforeEach(() => {
    mockPrisma.importRow.findFirst.mockResolvedValue(expenseRow)
    mockPrisma.importRow.updateMany.mockResolvedValue({ count: 1 })
    mockPrisma.transaction.create.mockResolvedValue({ id: 'tx-new' })
    mockPrisma.category.findFirst.mockResolvedValue({ id: 'cat-1' })
  })

  it('only finds rows of the user’s own batches', async () => {
    mockPrisma.importRow.findFirst.mockResolvedValue(null)
    expect(await reviewImportRowForUser(USER, 'row-x', { action: 'ignore' })).toEqual({
      ok: false,
      error: 'Import row not found or access denied',
    })
    expect(mockPrisma.importRow.findFirst).toHaveBeenCalledWith({ where: { id: 'row-x', batch: { userId: USER } } })
  })

  it('confirms an expense into the ledger with entrySource IMPORT and the row’s externalId', async () => {
    const r = await reviewImportRowForUser(USER, 'row-1', { action: 'confirm', categoryId: 'cat-1', description: ' Groceries ' })

    expect(r).toEqual({ ok: true, data: { transactionId: 'tx-new' } })
    expect(mockPrisma.category.findFirst).toHaveBeenCalledWith({ where: { id: 'cat-1', userId: USER } })
    expect(mockPrisma.importRow.updateMany).toHaveBeenCalledWith({
      where: { id: 'row-1', status: 'NEEDS_REVIEW' },
      data: { status: 'CONFIRMED', categoryId: 'cat-1' },
    })
    expect(mockPrisma.transaction.create).toHaveBeenCalledWith({
      data: {
        userId: USER,
        type: 'EXPENSE',
        amount: 45.2,
        currency: 'GEL',
        date: day('2026-11-03'),
        categoryId: 'cat-1',
        incomeSourceId: null,
        description: 'Groceries',
        entrySource: 'IMPORT',
        externalId: 'import:CSV:TX1001',
      },
    })
    expect(mockPrisma.importRow.update).toHaveBeenCalledWith({ where: { id: 'row-1' }, data: { transactionId: 'tx-new' } })
    expect(mockPrisma.importBatch.update).toHaveBeenCalledWith({ where: { id: 'batch-1' }, data: { status: 'COMPLETED' } })
  })

  it('keeps the batch in review while rows remain', async () => {
    mockPrisma.importRow.count.mockResolvedValue(3)
    await reviewImportRowForUser(USER, 'row-1', { action: 'ignore' })
    expect(mockPrisma.importRow.updateMany).toHaveBeenCalledWith({
      where: { id: 'row-1', status: 'NEEDS_REVIEW' },
      data: { status: 'IGNORED' },
    })
    expect(mockPrisma.importBatch.update).toHaveBeenCalledWith({ where: { id: 'batch-1' }, data: { status: 'REVIEW_NEEDED' } })
  })

  it('requires an owned category for an expense', async () => {
    expect(await reviewImportRowForUser(USER, 'row-1', { action: 'confirm' })).toEqual({ ok: false, error: 'Choose a category' })
    mockPrisma.category.findFirst.mockResolvedValue(null)
    expect(await reviewImportRowForUser(USER, 'row-1', { action: 'confirm', categoryId: 'foreign' })).toEqual({
      ok: false,
      error: 'Category not found or access denied',
    })
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
  })

  it('confirms income with an optional variable source; a stable source is refused', async () => {
    mockPrisma.importRow.findFirst.mockResolvedValue({ ...expenseRow, amount: decimal(3200) })
    mockPrisma.incomeSource.findFirst.mockResolvedValue({ id: 'src-1', type: 'STABLE' })
    expect(await reviewImportRowForUser(USER, 'row-1', { action: 'confirm', incomeSourceId: 'src-1' })).toEqual({
      ok: false,
      error: 'Stable income is recorded automatically every month',
    })

    mockPrisma.incomeSource.findFirst.mockResolvedValue({ id: 'src-2', type: 'VARIABLE' })
    await reviewImportRowForUser(USER, 'row-1', { action: 'confirm', incomeSourceId: 'src-2', categoryId: 'cat-1' })
    expect(mockPrisma.incomeSource.findFirst).toHaveBeenCalledWith({ where: { id: 'src-2', userId: USER } })
    expect(mockPrisma.transaction.create.mock.calls[0][0].data).toMatchObject({
      type: 'INCOME',
      amount: 3200,
      incomeSourceId: 'src-2',
      categoryId: null,
    })
  })

  it('refuses a row that was already reviewed (also when another request wins the race)', async () => {
    mockPrisma.importRow.findFirst.mockResolvedValue({ ...expenseRow, status: 'IGNORED' })
    expect(await reviewImportRowForUser(USER, 'row-1', { action: 'ignore' })).toEqual({
      ok: false,
      error: 'This row has already been reviewed',
    })

    mockPrisma.importRow.findFirst.mockResolvedValue(expenseRow)
    mockPrisma.importRow.updateMany.mockResolvedValue({ count: 0 })
    expect(await reviewImportRowForUser(USER, 'row-1', { action: 'confirm', categoryId: 'cat-1' })).toEqual({
      ok: false,
      error: 'This row has already been reviewed',
    })
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
  })

  it('marks the row DUPLICATE when the ledger already holds its externalId', async () => {
    mockPrisma.transaction.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' })
    )
    const r = await reviewImportRowForUser(USER, 'row-1', { action: 'confirm', categoryId: 'cat-1' })
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/already in your ledger/) })
    expect(mockPrisma.importRow.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'row-1', status: 'NEEDS_REVIEW' },
      data: { status: 'DUPLICATE' },
    })
  })

  it('links to a manual entry: no new transaction, the entry gets the externalId', async () => {
    mockPrisma.transaction.findFirst.mockResolvedValue({ id: 'manual-1', type: 'EXPENSE', entrySource: 'MANUAL', externalId: null })
    const r = await reviewImportRowForUser(USER, 'row-1', { action: 'link', transactionId: 'manual-1' })

    expect(r).toEqual({ ok: true, data: { transactionId: 'manual-1' } })
    expect(mockPrisma.transaction.findFirst).toHaveBeenCalledWith({ where: { id: 'manual-1', userId: USER } })
    expect(mockPrisma.importRow.updateMany).toHaveBeenCalledWith({
      where: { id: 'row-1', status: 'NEEDS_REVIEW' },
      data: { status: 'CONFIRMED', transactionId: 'manual-1' },
    })
    expect(mockPrisma.transaction.update).toHaveBeenCalledWith({
      where: { id: 'manual-1' },
      data: { externalId: 'import:CSV:TX1001' },
    })
    expect(mockPrisma.transaction.create).not.toHaveBeenCalled()
  })

  it('links to a stable-income accrual without overwriting its accrual key', async () => {
    mockPrisma.importRow.findFirst.mockResolvedValue({ ...expenseRow, amount: decimal(3200) })
    mockPrisma.transaction.findFirst.mockResolvedValue({ id: 'auto-1', type: 'INCOME', entrySource: 'AUTO', externalId: 'auto:src:2026-11' })
    expect((await reviewImportRowForUser(USER, 'row-1', { action: 'link', transactionId: 'auto-1' })).ok).toBe(true)
    expect(mockPrisma.transaction.update).not.toHaveBeenCalled()
  })

  it('refuses to link to another user’s, an imported or an opposite-type transaction', async () => {
    mockPrisma.transaction.findFirst.mockResolvedValue(null)
    expect((await reviewImportRowForUser(USER, 'row-1', { action: 'link', transactionId: 'x' })).ok).toBe(false)
    mockPrisma.transaction.findFirst.mockResolvedValue({ id: 'i', type: 'EXPENSE', entrySource: 'IMPORT', externalId: 'import:h:1' })
    expect((await reviewImportRowForUser(USER, 'row-1', { action: 'link', transactionId: 'i' })).ok).toBe(false)
    mockPrisma.transaction.findFirst.mockResolvedValue({ id: 'm', type: 'INCOME', entrySource: 'MANUAL', externalId: null })
    expect((await reviewImportRowForUser(USER, 'row-1', { action: 'link', transactionId: 'm' })).ok).toBe(false)
    expect(mockPrisma.importRow.updateMany).not.toHaveBeenCalled()
  })
})

describe('undoImportBatchForUser', () => {
  beforeEach(() => {
    mockPrisma.importBatch.findFirst.mockResolvedValue({
      id: 'batch-1',
      rows: [
        { transactionId: 'tx-a', externalId: 'import:CSV:1' },
        { transactionId: 'tx-b', externalId: 'import:CSV:2' },
        { transactionId: 'manual-1', externalId: 'import:CSV:3' },
        { transactionId: 'auto-1', externalId: 'import:CSV:4' },
      ],
    })
    mockPrisma.transaction.findMany.mockResolvedValue([
      { id: 'tx-a', entrySource: 'IMPORT', externalId: 'import:CSV:1' },
      // tx-b was already deleted by the user — not returned
      { id: 'manual-1', entrySource: 'MANUAL', externalId: 'import:CSV:3' },
      { id: 'auto-1', entrySource: 'AUTO', externalId: 'auto:src:2026-11' },
    ])
  })

  it('deletes the created transactions, unlinks manual ones and removes the batch atomically', async () => {
    const r = await undoImportBatchForUser(USER, 'batch-1')

    expect(r).toEqual({ ok: true, data: { deletedTransactions: 1, unlinkedTransactions: 1 } })
    expect(mockPrisma.importBatch.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'batch-1', userId: USER } }))
    expect(mockPrisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['tx-a', 'tx-b', 'manual-1', 'auto-1'] }, userId: USER } })
    )
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
    expect(mockPrisma.transaction.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['tx-a'] }, userId: USER } })
    expect(mockPrisma.transaction.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['manual-1'] }, userId: USER },
      data: { externalId: null },
    })
    expect(mockPrisma.importBatch.delete).toHaveBeenCalledWith({ where: { id: 'batch-1' } })
  })

  it('refuses another user’s batch', async () => {
    mockPrisma.importBatch.findFirst.mockResolvedValue(null)
    expect(await undoImportBatchForUser(USER, 'batch-x')).toEqual({ ok: false, error: 'Import not found or access denied' })
    expect(mockPrisma.importBatch.delete).not.toHaveBeenCalled()
  })

  it('is blocked while an imported transaction funds a goal or pays a debt installment', async () => {
    mockPrisma.goalContribution.count.mockResolvedValue(1)
    expect((await undoImportBatchForUser(USER, 'batch-1')).ok).toBe(false)
    expect(mockPrisma.goalContribution.count).toHaveBeenCalledWith({ where: { transactionId: { in: ['tx-a'] } } })
    expect(mockPrisma.transaction.deleteMany).not.toHaveBeenCalled()
    expect(mockPrisma.importBatch.delete).not.toHaveBeenCalled()
  })
})
