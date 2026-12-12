import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { cellToText, looksLikeXlsx, readXlsxCells } from './xlsx'
import { readStatementFile } from './parser'

async function workbookBytes(build: (wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook()
  build(wb)
  return new Uint8Array(await wb.xlsx.writeBuffer())
}

describe('cellToText', () => {
  it('flattens the value shapes exceljs returns', () => {
    expect(cellToText(null)).toBe('')
    expect(cellToText(' SHOP ')).toBe('SHOP')
    expect(cellToText(-45.2)).toBe('-45.2')
    expect(cellToText(new Date(Date.UTC(2026, 10, 3)))).toBe('2026-11-03')
    expect(cellToText({ richText: [{ text: 'GOOD' }, { text: 'WILL' }] })).toBe('GOODWILL')
    expect(cellToText({ formula: 'A1+A2', result: 7 })).toBe('7')
    expect(cellToText({ text: 'link', hyperlink: 'https://example.com' })).toBe('link')
    expect(cellToText({ error: '#N/A' })).toBe('')
    expect(cellToText(true)).toBe('TRUE')
  })
})

describe('readXlsxCells', () => {
  it('reads the busiest sheet, with dates as yyyy-mm-dd', async () => {
    const bytes = await workbookBytes((wb) => {
      wb.addWorksheet('Info').addRow(['Statement'])
      const s = wb.addWorksheet('Transactions')
      s.addRow(['Account', 'GE00TB0000000000000001'])
      s.addRow([])
      s.addRow(['Date', 'Description', 'Paid Out', 'Paid In'])
      s.addRow([new Date(Date.UTC(2026, 10, 2)), 'POS - GOODWILL', 45.2, null])
      s.addRow([new Date(Date.UTC(2026, 10, 4)), { richText: [{ text: 'Salary' }] }, null, { formula: '3000+200', result: 3200 }])
    })
    expect(looksLikeXlsx(bytes)).toBe(true)
    expect(await readXlsxCells(bytes)).toEqual([
      ['Account', 'GE00TB0000000000000001'],
      ['Date', 'Description', 'Paid Out', 'Paid In'],
      ['2026-11-02', 'POS - GOODWILL', '45.2'],
      ['2026-11-04', 'Salary', '', '3200'],
    ])
  })

  it('goes through readStatementFile into a table', async () => {
    const bytes = await workbookBytes((wb) => {
      const s = wb.addWorksheet('S')
      s.addRow(['Date', 'Description', 'Amount'])
      s.addRow([new Date(Date.UTC(2026, 10, 2)), 'SHOP', -5])
    })
    const read = await readStatementFile('nov.xlsx', bytes)
    expect(read).toEqual({
      ok: true,
      table: { headers: ['Date', 'Description', 'Amount'], rows: [['2026-11-02', 'SHOP', '-5']], headerLine: 1 },
    })
  })

  it('rejects a corrupt workbook and an old .xls without throwing', async () => {
    expect(await readStatementFile('x.xlsx', new TextEncoder().encode('not a zip'))).toEqual({ ok: false, error: 'unreadable' })
    expect(await readStatementFile('x.xlsx', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).toEqual({ ok: false, error: 'unreadable' })
    expect(await readStatementFile('x.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toEqual({ ok: false, error: 'unsupported' })
  })
})
