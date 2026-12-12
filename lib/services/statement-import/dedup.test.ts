import { describe, expect, it } from 'vitest'
import { findDuplicates, type ExistingTransaction } from './dedup'
import type { ParsedRow } from './external-id'

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const row = (externalId: string, over: Partial<ParsedRow> = {}): ParsedRow => ({
  externalId,
  line: 2,
  date: day('2026-11-18'),
  amount: -18,
  currency: 'GEL',
  description: 'RESTAURANT',
  bankId: null,
  account: null,
  ...over,
})
const manual = (id: string, over: Partial<ExistingTransaction> = {}): ExistingTransaction => ({
  id,
  type: 'EXPENSE',
  amount: 18,
  currency: 'GEL',
  date: day('2026-11-18'),
  ...over,
})

describe('findDuplicates', () => {
  it('marks a known externalId as DUPLICATE', () => {
    expect(findDuplicates([row('a'), row('b')], new Set(['a']), [])).toEqual([
      { status: 'DUPLICATE' },
      { status: 'NEW', possibleDuplicateId: null },
    ])
  })

  it('marks a repeated externalId within the file as DUPLICATE', () => {
    expect(findDuplicates([row('a'), row('a')], new Set(), []).map((r) => r.status)).toEqual(['NEW', 'DUPLICATE'])
  })

  it('offers a manual entry with the same amount within ±2 days', () => {
    expect(findDuplicates([row('a')], new Set(), [manual('m1', { date: day('2026-11-16') })])).toEqual([
      { status: 'NEW', possibleDuplicateId: 'm1' },
    ])
  })

  it('ignores a manual entry 5 days away, of another amount, currency or type', () => {
    const candidates = [
      manual('far', { date: day('2026-11-23') }),
      manual('amount', { amount: 18.5 }),
      manual('currency', { currency: 'USD' }),
      manual('type', { type: 'INCOME' }),
    ]
    expect(findDuplicates([row('a')], new Set(), candidates)).toEqual([{ status: 'NEW', possibleDuplicateId: null }])
  })

  it('matches income rows to income entries and prefers the closest date', () => {
    const candidates = [
      manual('two-days', { type: 'INCOME', amount: 3200, date: day('2026-11-07') }),
      manual('same-day', { type: 'INCOME', amount: 3200, date: day('2026-11-05') }),
    ]
    const result = findDuplicates([row('s', { amount: 3200, date: day('2026-11-05') })], new Set(), candidates)
    expect(result).toEqual([{ status: 'NEW', possibleDuplicateId: 'same-day' }])
  })

  it('offers each manual entry for one line only', () => {
    const result = findDuplicates([row('a'), row('b')], new Set(), [manual('m1')])
    expect(result).toEqual([
      { status: 'NEW', possibleDuplicateId: 'm1' },
      { status: 'NEW', possibleDuplicateId: null },
    ])
  })
})
