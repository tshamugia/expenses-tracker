import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { guessMapping } from './mapping'
import { MAX_STATEMENT_BYTES, parseWithMapping, readStatementFile } from './parser'

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, '__fixtures__', name)))
const OPTIONS = { defaultCurrency: 'GEL', supportedCurrencies: ['GEL', 'USD', 'EUR'] as const }

describe('readStatementFile', () => {
  it('reads a CSV export with preamble lines', async () => {
    const read = await readStatementFile('statement.csv', fixture('generic.csv'))
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.table.headers).toEqual(['Date', 'Description', 'Amount', 'Currency', 'Reference'])
    expect(read.table.headerLine).toBe(3)
    expect(read.table.rows).toHaveLength(5)
  })

  it('rejects empty, oversized, binary and non-CSV files without throwing', async () => {
    expect(await readStatementFile('a.csv', new Uint8Array())).toEqual({ ok: false, error: 'empty' })
    expect(await readStatementFile('a.csv', new Uint8Array(MAX_STATEMENT_BYTES + 1))).toEqual({ ok: false, error: 'tooLarge' })
    expect(await readStatementFile('a.pdf', fixture('generic.csv'))).toEqual({ ok: false, error: 'unsupported' })
    expect(await readStatementFile('a.csv', new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toEqual({ ok: false, error: 'unreadable' })
    expect(await readStatementFile('a.csv', new TextEncoder().encode('just one line'))).toEqual({ ok: false, error: 'empty' })
  })
})

describe('parseWithMapping on the generic fixture', () => {
  it('parses every transaction, skips the total line and is deterministic', async () => {
    const read = await readStatementFile('statement.csv', fixture('generic.csv'))
    if (!read.ok) throw new Error('fixture unreadable')
    const mapping = guessMapping(read.table.headers)
    const first = parseWithMapping(read.table, mapping, 'CSV', OPTIONS)

    expect(first.rows.map((r) => [r.description, r.amount, r.currency, r.externalId])).toEqual([
      ['SHOP GOODWILL TBILISI', -45.2, 'GEL', 'import:CSV:TX1001'],
      ['COFFEE LAB, VAKE', -8.5, 'GEL', 'import:CSV:TX1002'],
      ['Salary November', 3200, 'GEL', 'import:CSV:TX1003'],
      ['NETFLIX.COM', -15.99, 'USD', 'import:CSV:TX1004'],
    ])
    expect(first.skipped).toEqual([{ line: 8, reason: 'date' }])
    expect(parseWithMapping(read.table, mapping, 'CSV', OPTIONS)).toEqual(first)
  })
})
