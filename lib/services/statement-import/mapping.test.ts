import { describe, expect, it } from 'vitest'
import { applyMapping, guessMapping, toTable, validateMapping, type RawTable } from './mapping'

const OPTIONS = { defaultCurrency: 'GEL', supportedCurrencies: ['GEL', 'USD', 'EUR'] as const }
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

describe('toTable', () => {
  it('skips preamble lines and pads short rows', () => {
    const table = toTable([
      ['Account statement', 'GE00TB0000'],
      ['Period', '01.11.2026 - 30.11.2026'],
      ['Date', 'Description', 'Amount', 'Currency'],
      ['03.11.2026', 'SHOP', '-1'],
    ])
    expect(table).toEqual({
      headers: ['Date', 'Description', 'Amount', 'Currency'],
      rows: [['03.11.2026', 'SHOP', '-1', '']],
      headerLine: 3,
    })
  })

  it('names blank header cells and rejects a file without a header', () => {
    expect(toTable([['Date', '', 'Amount'], ['1.1.2026', 'x', '1']])?.headers).toEqual(['Date', '#2', 'Amount'])
    expect(toTable([['1.1.2026', '5']])).toBeNull()
    expect(toTable([])).toBeNull()
  })
})

describe('guessMapping', () => {
  it('maps English headers with a signed amount column', () => {
    expect(guessMapping(['Date', 'Description', 'Amount', 'Currency', 'Reference'])).toEqual({
      date: 0,
      description: 1,
      amount: 2,
      debit: null,
      credit: null,
      currency: 3,
      externalId: 4,
      account: null,
      invertSign: false,
      dateOrder: 'auto',
    })
  })

  it('maps Georgian headers with debit/credit columns', () => {
    const m = guessMapping(['თარიღი', 'დანიშნულება', 'დებეტი', 'კრედიტი', 'ვალუტა', 'ანგარიში'])
    expect(m).toMatchObject({ date: 0, description: 1, amount: null, debit: 2, credit: 3, currency: 4, account: 5 })
  })

  it('falls back to the first free column for the description', () => {
    expect(guessMapping(['Date', 'Amount', 'Text'])).toMatchObject({ date: 0, amount: 1, description: 2 })
  })
})

describe('validateMapping', () => {
  it('needs a date, a description and an amount (or debit/credit)', () => {
    expect(validateMapping({ date: 0, description: 1, amount: 2 }, 3)).toBeNull()
    expect(validateMapping({ date: 0, description: 1, debit: 2 }, 3)).toBeNull()
    expect(validateMapping({ date: 0, description: 1 }, 3)?.error).toMatch(/amount/)
    expect(validateMapping({ date: 0, description: 1 }, 3)?.code).toBe('mappingChooseAmount')
    expect(validateMapping({ date: 0, description: 1, amount: 5 }, 3)?.error).toBe('Column out of range')
    expect(validateMapping({ date: -1, description: 1, amount: 2 }, 3)?.error).toBe('Column out of range')
    expect(validateMapping({ date: 0.5 as number, description: 1, amount: 2 }, 3)).toEqual({
      error: 'Column out of range',
      code: 'mappingColumnOutOfRange',
    })
  })
})

describe('applyMapping', () => {
  const table: RawTable = {
    headers: ['Date', 'Description', 'Amount', 'Currency', 'Ref'],
    headerLine: 1,
    rows: [
      ['03.11.2026', '  SHOP   GOODWILL ', '-45.20', 'gel', 'A1'],
      ['05.11.2026', 'Salary', '3,200.00', '', ''],
      ['06.11.2026', 'Exchange', '0', 'GEL', ''],
      ['07.11.2026', 'Shop abroad', '-10', 'TRY', ''],
      ['Total', '', '3130', '', ''],
      ['08.11.2026', 'Broken', 'n/a', 'GEL', ''],
      ['09.11.2026', '', '-1', 'GEL', ''],
    ],
  }

  it('reads valid rows and reports why the others were skipped', () => {
    const result = applyMapping(table, { date: 0, description: 1, amount: 2, currency: 3, externalId: 4 }, OPTIONS)
    expect(result.lines).toEqual([
      { line: 2, date: day('2026-11-03'), amount: -45.2, currency: 'GEL', description: 'SHOP GOODWILL', bankId: 'A1', account: null },
      { line: 3, date: day('2026-11-05'), amount: 3200, currency: 'GEL', description: 'Salary', bankId: null, account: null },
    ])
    expect(result.skipped).toEqual([
      { line: 4, reason: 'zero' },
      { line: 5, reason: 'currency' },
      { line: 6, reason: 'date' },
      { line: 7, reason: 'amount' },
      { line: 8, reason: 'description' },
    ])
  })

  it('combines debit and credit columns and uses the default currency', () => {
    const t: RawTable = {
      headers: ['Date', 'Text', 'Out', 'In'],
      headerLine: 1,
      rows: [
        ['01.12.2026', 'Rent', '500,00', ''],
        ['02.12.2026', 'Refund', '', '20.5'],
        ['03.12.2026', 'Fee shown negative', '-1.50', ''],
      ],
    }
    const result = applyMapping(t, { date: 0, description: 1, debit: 2, credit: 3 }, { ...OPTIONS, defaultCurrency: 'USD' })
    expect(result.lines.map((l) => [l.amount, l.currency])).toEqual([
      [-500, 'USD'],
      [20.5, 'USD'],
      [-1.5, 'USD'],
    ])
  })

  it('inverts the sign when the bank shows spending as positive', () => {
    const t: RawTable = { headers: ['Date', 'Text', 'Amount'], headerLine: 1, rows: [['01.12.2026', 'Rent', '500']] }
    expect(applyMapping(t, { date: 0, description: 1, amount: 2, invertSign: true }, OPTIONS).lines[0].amount).toBe(-500)
  })

  it('detects month-first dates for the whole column', () => {
    const t: RawTable = {
      headers: ['Date', 'Text', 'Amount'],
      headerLine: 1,
      rows: [
        ['02/01/2026', 'A', '-1'],
        ['02/13/2026', 'B', '-1'],
      ],
    }
    expect(applyMapping(t, { date: 0, description: 1, amount: 2 }, OPTIONS).lines.map((l) => l.date)).toEqual([
      day('2026-02-01'),
      day('2026-02-13'),
    ])
  })
})
