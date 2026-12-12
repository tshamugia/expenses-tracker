/**
 * Statement parsers (Phase 6A). A parser turns a file's table of cells into
 * statement lines. Every parser here is mapping-driven: the generic CSV
 * parser takes the user's column mapping; bank presets (TBC, Bank of Georgia)
 * plug in as parsers with a fixed mapping.
 */

import { decodeText, parseCsv } from './csv'
import { assignExternalIds, type ParsedRow } from './external-id'
import { applyMapping, toTable, type ColumnMapping, type ParseOptions, type ParseResult, type RawTable } from './mapping'
import { BOG_PRESET, createPresetParser, TBC_PRESET } from './presets'
import { looksLikeXlsx, readXlsxCells } from './xlsx'

export interface StatementParser {
  /** Stored as ImportBatch.bank and namespaces bank transaction ids. */
  id: string
  /** Whether this parser recognises the file from its header row. */
  detect(table: RawTable): boolean
  /** The mapping this parser applies to the table, or null when it cannot. */
  mapping(table: RawTable): ColumnMapping | null
}

/** The generic parser: the user supplies the mapping, so it never auto-detects. */
export const CSV_PARSER_ID = 'CSV'

export interface ParsedStatement extends Omit<ParseResult, 'lines'> {
  rows: ParsedRow[]
}

/** Apply a mapping and give every line its stable external id. */
export function parseWithMapping(
  table: RawTable,
  mapping: ColumnMapping,
  source: string,
  options: ParseOptions
): ParsedStatement {
  const { lines, skipped } = applyMapping(table, mapping, options)
  return { rows: assignExternalIds(lines, source), skipped }
}

export const MAX_STATEMENT_BYTES = 1_000_000
export const MAX_STATEMENT_ROWS = 2_000

export type ReadOutcome = { ok: true; table: RawTable } | { ok: false; error: 'empty' | 'unreadable' | 'unsupported' | 'tooLarge' }

/** Read an uploaded statement file (CSV or XLSX) into a table of cells. */
export async function readStatementFile(fileName: string, bytes: Uint8Array): Promise<ReadOutcome> {
  if (bytes.byteLength === 0) return { ok: false, error: 'empty' }
  if (bytes.byteLength > MAX_STATEMENT_BYTES) return { ok: false, error: 'tooLarge' }
  const ext = fileName.toLowerCase().split('.').pop() ?? ''

  let cells: string[][]
  if (ext === 'xlsx') {
    if (!looksLikeXlsx(bytes)) return { ok: false, error: 'unreadable' }
    const read = await readXlsxCells(bytes)
    if (!read) return { ok: false, error: 'unreadable' }
    cells = read
  } else if (['csv', 'txt', 'tsv'].includes(ext)) {
    const text = decodeText(bytes)
    if (text.includes('\u0000')) return { ok: false, error: 'unreadable' }
    cells = parseCsv(text)
  } else {
    return { ok: false, error: 'unsupported' }
  }

  const table = toTable(cells)
  if (!table || table.rows.length === 0) return { ok: false, error: 'empty' }
  if (table.rows.length > MAX_STATEMENT_ROWS) return { ok: false, error: 'tooLarge' }
  return { ok: true, table }
}

/**
 * Bank presets (data-driven, see presets.ts). Their header aliases are not yet
 * verified against real exports, so a detected preset only pre-fills the
 * mapping; the user always sees and can change it.
 */
export const PRESET_PARSERS: (StatementParser & { verified: boolean })[] = [
  createPresetParser(TBC_PRESET),
  createPresetParser(BOG_PRESET),
]

/** The one preset that recognises this table; null when none or more than one does. */
export function detectParser(table: RawTable, presets: StatementParser[] = PRESET_PARSERS): StatementParser | null {
  const matches = presets.filter((p) => p.detect(table))
  return matches.length === 1 ? matches[0] : null
}
