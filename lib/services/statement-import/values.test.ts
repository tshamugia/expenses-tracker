import { describe, expect, it } from 'vitest'
import { detectDateOrder, normalizeCurrency, parseAmount, parseStatementDate } from './values'

describe('parseAmount', () => {
  it.each([
    ['-12.50', -12.5],
    ['12,50', 12.5],
    ['1 234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1.234,56', 1234.56],
    ['1,234', 1234],
    ['1,234,567', 1234567],
    ['(12.50)', -12.5],
    ['12.50-', -12.5],
    ['+7', 7],
    ['₾12.50', 12.5],
    ['-45.20 GEL', -45.2],
    ['−3.10', -3.1],
    ['0.005', 0.01],
  ])('%s → %s', (raw, expected) => {
    expect(parseAmount(raw)).toBe(expected)
  })

  it.each(['', 'abc', '-', '12a34', '1-2'])('rejects %j', (raw) => {
    expect(parseAmount(raw)).toBeNull()
  })
})

describe('parseStatementDate', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

  it('reads Georgian day-first dates as UTC midnight, ignoring the time', () => {
    expect(parseStatementDate('03.11.2026')).toEqual(day('2026-11-03'))
    expect(parseStatementDate('3/11/2026 14:05')).toEqual(day('2026-11-03'))
    expect(parseStatementDate('03-11-26')).toEqual(day('2026-11-03'))
  })

  it('reads year-first dates and ISO timestamps', () => {
    expect(parseStatementDate('2026-11-03')).toEqual(day('2026-11-03'))
    expect(parseStatementDate('2026-11-03T23:59:00+04:00')).toEqual(day('2026-11-03'))
  })

  it('honours month-first order', () => {
    expect(parseStatementDate('11/03/2026', 'MDY')).toEqual(day('2026-11-03'))
  })

  it('reads Excel serial day numbers', () => {
    expect(parseStatementDate('46329')).toEqual(day('2026-11-03'))
  })

  it.each(['31.02.2026', '2026-13-01', 'Total', '', '12345'])('rejects %j', (raw) => {
    expect(parseStatementDate(raw)).toBeNull()
  })
})

describe('detectDateOrder', () => {
  it('is day-first unless a second part above 12 proves month-first', () => {
    expect(detectDateOrder(['01.02.2026', '03.04.2026'])).toBe('DMY')
    expect(detectDateOrder(['13.02.2026'])).toBe('DMY')
    expect(detectDateOrder(['02/13/2026', '02/01/2026'])).toBe('MDY')
    expect(detectDateOrder(['2026-02-13'])).toBe('DMY')
  })
})

describe('normalizeCurrency', () => {
  it('maps signs and names to ISO codes', () => {
    expect(normalizeCurrency('gel')).toBe('GEL')
    expect(normalizeCurrency('₾')).toBe('GEL')
    expect(normalizeCurrency('ლარი')).toBe('GEL')
    expect(normalizeCurrency('$')).toBe('USD')
    expect(normalizeCurrency('€')).toBe('EUR')
    expect(normalizeCurrency(' try ')).toBe('TRY')
  })
})
