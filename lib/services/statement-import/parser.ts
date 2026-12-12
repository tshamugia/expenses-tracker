/**
 * Statement parsers (Phase 6A). A parser turns a file's table of cells into
 * statement lines. Every parser here is mapping-driven: the generic CSV
 * parser takes the user's column mapping; bank presets (TBC, Bank of Georgia)
 * plug in as parsers with a fixed mapping.
 */

import { decodeText, parseCsv } from './csv'
import { assignExternalIds, type ParsedRow } from './external-id'
import { applyMapping, toTable, type ColumnMapping, type ParseOptions, type ParseResult, type RawTable } from './mapping'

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

/** Read an uploaded statement file into a table of cells. */
export async function readStatementFile(fileName: string, bytes: Uint8Array): Promise<ReadOutcome> {
  if (bytes.byteLength === 0) return { ok: false, error: 'empty' }
  if (bytes.byteLength > MAX_STATEMENT_BYTES) return { ok: false, error: 'tooLarge' }
  const ext = fileName.toLowerCase().split('.').pop() ?? ''
  if (!['csv', 'txt', 'tsv'].includes(ext)) return { ok: false, error: 'unsupported' }

  const text = decodeText(bytes)
  if (text.includes('\u0000')) return { ok: false, error: 'unreadable' }
  const table = toTable(parseCsv(text))
  if (!table || table.rows.length === 0) return { ok: false, error: 'empty' }
  if (table.rows.length > MAX_STATEMENT_ROWS) return { ok: false, error: 'tooLarge' }
  return { ok: true, table }
}

/** Bank presets, tried in order against the header row. */
export const PRESET_PARSERS: StatementParser[] = []

/** The preset that recognises this table, if any. */
export function detectParser(table: RawTable, presets: StatementParser[] = PRESET_PARSERS): StatementParser | null {
  return presets.find((p) => p.detect(table)) ?? null
}
