import { describe, expect, it } from 'vitest'
import { assignExternalIds, hashKey } from './external-id'
import type { ParsedLine } from './mapping'

const line = (over: Partial<ParsedLine> = {}): ParsedLine => ({
  line: 2,
  date: new Date('2026-11-03T00:00:00.000Z'),
  amount: -8.5,
  currency: 'GEL',
  description: 'COFFEE LAB',
  bankId: null,
  account: null,
  ...over,
})

describe('assignExternalIds', () => {
  it('uses the bank id when the file has one, namespaced by source', () => {
    expect(assignExternalIds([line({ bankId: 'TX1' })], 'CSV')[0].externalId).toBe('import:CSV:TX1')
  })

  it('hashes date|amount|currency|description|account deterministically', () => {
    const [a] = assignExternalIds([line()], 'CSV')
    const [b] = assignExternalIds([line({ line: 40, description: '  coffee   lab ' })], 'TBC')
    expect(a.externalId).toMatch(/^import:h:[0-9a-f]{64}$/)
    // Line number, source, case and spacing do not change the id
    expect(b.externalId).toBe(a.externalId)
    expect(assignExternalIds([line({ amount: -8.51 })], 'CSV')[0].externalId).not.toBe(a.externalId)
    expect(assignExternalIds([line({ account: 'GE01' })], 'CSV')[0].externalId).not.toBe(a.externalId)
  })

  it('numbers identical lines within one file so both are kept, the same way every time', () => {
    const ids = assignExternalIds([line(), line({ line: 3 }), line({ line: 4 })], 'CSV').map((r) => r.externalId)
    expect(new Set(ids).size).toBe(3)
    expect(ids[1]).toBe(`${ids[0]}#2`)
    expect(ids[2]).toBe(`${ids[0]}#3`)
    expect(assignExternalIds([line(), line({ line: 3 }), line({ line: 4 })], 'CSV').map((r) => r.externalId)).toEqual(ids)
  })

  it('hash key uses the calendar day and two decimals', () => {
    expect(hashKey(line())).toBe('2026-11-03|-8.50|GEL|COFFEE LAB|')
  })
})
