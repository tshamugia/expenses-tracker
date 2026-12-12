/**
 * Bank presets for statement import (Phase 6A): TBC Bank and Bank of Georgia.
 *
 * UNVERIFIED. The phase spec (§4.1, §9 step 6.1) leaves the exact export
 * formats to be pinned down from real, anonymised statements, which were not
 * available when this was written. Each preset is therefore plain data — the
 * header names (English and Georgian) a column may carry — and resolves to an
 * ordinary column mapping that the user sees and can correct before
 * importing. Once real exports are at hand, adjust the aliases and add the
 * files to __fixtures__/ with a test; no parser code needs to change.
 */

import type { ColumnMapping, RawTable } from './mapping'
import type { StatementParser } from './parser'

type MappedField = 'date' | 'description' | 'amount' | 'debit' | 'credit' | 'currency' | 'externalId' | 'account'

export interface BankPresetConfig {
  id: string
  /** Header names per field, matched case- and punctuation-insensitively. First match wins. */
  columns: Partial<Record<MappedField, string[]>>
  /** At least one of these headers must be present for auto-detection. */
  markers: string[]
  dateOrder: ColumnMapping['dateOrder']
  /** False until the aliases have been checked against a real export. */
  verified: boolean
}

export const TBC_PRESET: BankPresetConfig = {
  id: 'TBC',
  verified: false,
  dateOrder: 'DMY',
  markers: ['paid out', 'paid in', 'გასული თანხა', 'შემოსული თანხა', 'გასავალი', 'შემოსავალი'],
  columns: {
    date: ['date', 'transaction date', 'თარიღი', 'ტრანზაქციის თარიღი', 'ოპერაციის თარიღი'],
    description: ['description', 'details', 'დანიშნულება', 'აღწერა', 'ოპერაციის შინაარსი', 'დეტალები'],
    debit: ['paid out', 'გასული თანხა', 'გასავალი', 'debit', 'დებეტი'],
    credit: ['paid in', 'შემოსული თანხა', 'შემოსავალი', 'credit', 'კრედიტი'],
    amount: ['amount', 'თანხა'],
    currency: ['currency', 'ვალუტა'],
    externalId: ['transaction id', 'ტრანზაქციის id', 'document number', 'საბუთის ნომერი', 'reference'],
    account: ['account', 'account number', 'ანგარიში', 'ანგარიშის ნომერი', 'card', 'ბარათი'],
  },
}

export const BOG_PRESET: BankPresetConfig = {
  id: 'BOG',
  verified: false,
  dateOrder: 'DMY',
  markers: ['debit', 'credit', 'დებეტი', 'კრედიტი'],
  columns: {
    date: ['date', 'operation date', 'posting date', 'თარიღი', 'ოპერაციის თარიღი'],
    description: ['description', 'operation details', 'details', 'დანიშნულება', 'ოპერაციის დეტალები', 'აღწერა'],
    debit: ['debit', 'დებეტი', 'outflow'],
    credit: ['credit', 'კრედიტი', 'inflow'],
    amount: ['amount', 'თანხა', 'transaction amount'],
    currency: ['currency', 'ვალუტა'],
    externalId: ['transaction id', 'operation id', 'ოპერაციის id', 'reference', 'document no', 'საბუთის ნომერი'],
    account: ['account', 'account number', 'ანგარიში', 'ანგარიშის ნომერი', 'card', 'ბარათი'],
  },
}

/** Lower-case, collapse whitespace, drop punctuation and the "№" sign. */
export function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[№#:."'()[\]*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Resolve a preset against a header row; null when date, description or an amount is missing. */
export function resolvePreset(config: BankPresetConfig, headers: string[]): ColumnMapping | null {
  const normalized = headers.map(normalizeHeader)
  const used = new Set<number>()
  const find = (field: MappedField): number | null => {
    for (const alias of config.columns[field] ?? []) {
      const i = normalized.findIndex((h, idx) => !used.has(idx) && h === normalizeHeader(alias))
      if (i >= 0) {
        used.add(i)
        return i
      }
    }
    return null
  }
  const date = find('date')
  const description = find('description')
  const debit = find('debit')
  const credit = find('credit')
  const amount = debit === null && credit === null ? find('amount') : null
  if (date === null || description === null || (amount === null && debit === null && credit === null)) {
    return null
  }
  return {
    date,
    description,
    amount,
    debit,
    credit,
    currency: find('currency'),
    externalId: find('externalId'),
    account: find('account'),
    invertSign: false,
    dateOrder: config.dateOrder,
  }
}

export function createPresetParser(config: BankPresetConfig): StatementParser & { verified: boolean } {
  const markers = config.markers.map(normalizeHeader)
  return {
    id: config.id,
    verified: config.verified,
    detect: (table: RawTable) =>
      table.headers.some((h) => markers.includes(normalizeHeader(h))) &&
      resolvePreset(config, table.headers) !== null,
    mapping: (table: RawTable) => resolvePreset(config, table.headers),
  }
}
