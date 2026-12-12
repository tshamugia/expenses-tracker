/**
 * XLSX reading for statement import (Phase 6A). Georgian banks usually
 * export statements as Excel files. The workbook's busiest worksheet is read
 * into rows of strings, so the same column mapping as for CSV applies.
 *
 * exceljs is loaded on demand: it is large and only needed on the server
 * when an XLSX file is uploaded.
 */

/** A cell value as exceljs returns it, reduced to the shapes we read. */
type CellValue =
  | null
  | undefined
  | string
  | number
  | boolean
  | Date
  | { text?: string; hyperlink?: string }
  | { richText: { text: string }[] }
  | { formula?: string; result?: unknown }
  | { error: string }

/** Turn a cell value into the text a CSV export would hold. Dates become yyyy-mm-dd. */
export function cellToText(value: CellValue): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) {
    // exceljs gives Excel's wall-clock date as a UTC Date
    return isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  }
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if ('richText' in value) return value.richText.map((r) => r.text).join('').trim()
  if ('error' in value) return ''
  if ('result' in value || 'formula' in value) return cellToText(value.result as CellValue)
  if ('text' in value) return String(value.text ?? '').trim()
  return ''
}

/** Whether the bytes start like a ZIP container (XLSX is a ZIP of XML files). */
export function looksLikeXlsx(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

/** Read the worksheet with the most rows; null when the file is not a readable workbook. */
export async function readXlsxCells(bytes: Uint8Array): Promise<string[][] | null> {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  try {
    // exceljs types Buffer against an older @types/node; any Node Buffer works
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as Parameters<typeof workbook.xlsx.load>[0])
  } catch {
    return null
  }

  let best: string[][] = []
  for (const sheet of workbook.worksheets) {
    const rows: string[][] = []
    sheet.eachRow((row) => {
      const cells: string[] = []
      // row.values is 1-based: index 0 is always empty
      const values = Array.isArray(row.values) ? row.values.slice(1) : []
      for (let i = 0; i < values.length; i++) cells.push(cellToText(values[i] as CellValue))
      if (cells.some((c) => c !== '')) rows.push(cells)
    })
    if (rows.length > best.length) best = rows
  }
  return best
}
