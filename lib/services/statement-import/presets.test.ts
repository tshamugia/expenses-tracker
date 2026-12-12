import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOG_PRESET, normalizeHeader, resolvePreset, TBC_PRESET } from './presets'
import { CSV_PARSER_ID, detectParser, parseWithMapping, PRESET_PARSERS, readStatementFile } from './parser'

// NOTE: the fixtures are synthetic (see __fixtures__/README.md). These tests pin
// down how the data-driven presets behave, not that they match real exports.
const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, '__fixtures__', name)))
const OPTIONS = { defaultCurrency: 'GEL', supportedCurrencies: ['GEL', 'USD', 'EUR'] as const }

async function table(name: string) {
  const read = await readStatementFile(name, fixture(name))
  if (!read.ok) throw new Error(`fixture ${name}: ${read.error}`)
  return read.table
}

describe('bank presets', () => {
  it('are marked unverified until checked against real exports', () => {
    expect(PRESET_PARSERS.map((p) => [p.id, p.verified])).toEqual([
      ['TBC', false],
      ['BOG', false],
    ])
  })

  it('normalise header names', () => {
    expect(normalizeHeader('  Paid  Out: ')).toBe('paid out')
    expect(normalizeHeader('საბუთის №')).toBe('საბუთის')
  })

  it('detect the TBC-shaped file and read its money out / in columns', async () => {
    const t = await table('tbc-synthetic.csv')
    const parser = detectParser(t)
    expect(parser?.id).toBe('TBC')
    const mapping = parser!.mapping(t)!
    expect(mapping).toMatchObject({ date: 0, description: 1, debit: 2, credit: 3, amount: null, externalId: 5, dateOrder: 'DMY' })

    const { rows } = parseWithMapping(t, mapping, 'TBC', OPTIONS)
    expect(rows.map((r) => [r.description, r.amount, r.externalId])).toEqual([
      ['POS - GOODWILL VAKE, TBILISI', -45.2, 'import:TBC:10001'],
      ['Transfer from employer', 3200, 'import:TBC:10002'],
      ['POS - WOLT, TBILISI', -22.4, 'import:TBC:10003'],
    ])
  })

  it('detect the Bank of Georgia-shaped file with Georgian headers and comma decimals', async () => {
    const t = await table('bog-synthetic.csv')
    const parser = detectParser(t)
    expect(parser?.id).toBe('BOG')
    const { rows } = parseWithMapping(t, parser!.mapping(t)!, 'BOG', OPTIONS)
    expect(rows.map((r) => [r.description, r.amount, r.currency, r.externalId])).toEqual([
      ['გადახდა - SPAR', -12.3, 'GEL', 'import:BOG:A-1'],
      ['ხელფასი', 3200, 'GEL', 'import:BOG:A-2'],
      ['NETFLIX.COM', -15.99, 'USD', 'import:BOG:A-3'],
    ])
  })

  it('leave a generic file to the custom mapping', async () => {
    expect(detectParser(await table('generic.csv'))).toBeNull()
    expect(CSV_PARSER_ID).toBe('CSV')
  })

  it('return null when required columns are missing, and no detection when ambiguous', () => {
    expect(resolvePreset(TBC_PRESET, ['Date', 'Paid Out'])).toBeNull()
    expect(resolvePreset(BOG_PRESET, ['Date', 'Description', 'Amount'])).toMatchObject({ amount: 2, debit: null, credit: null })
    const both = { headers: ['Date', 'Description', 'Paid Out', 'Debit'], rows: [], headerLine: 1 }
    expect(PRESET_PARSERS.filter((p) => p.detect(both))).toHaveLength(2)
    expect(detectParser(both)).toBeNull()
  })
})
