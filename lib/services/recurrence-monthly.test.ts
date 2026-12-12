import { describe, expect, it } from 'vitest'
import { monthlyOccurrenceFactor, toMonthlyAmount } from './recurrence-monthly'

describe('monthlyOccurrenceFactor', () => {
  it('is 1 for a monthly rule', () => {
    expect(monthlyOccurrenceFactor('RRULE:FREQ=MONTHLY;INTERVAL=1')).toBe(1)
    expect(monthlyOccurrenceFactor('RRULE:FREQ=MONTHLY')).toBe(1)
  })

  it('is 1/3 for a quarterly rule (MONTHLY, INTERVAL=3)', () => {
    expect(monthlyOccurrenceFactor('RRULE:FREQ=MONTHLY;INTERVAL=3')).toBeCloseTo(1 / 3, 10)
  })

  it('is 1/12 for a yearly rule', () => {
    expect(monthlyOccurrenceFactor('RRULE:FREQ=YEARLY;INTERVAL=1')).toBeCloseTo(1 / 12, 10)
  })

  it('is 1/24 for a yearly rule every 2 years', () => {
    expect(monthlyOccurrenceFactor('RRULE:FREQ=YEARLY;INTERVAL=2')).toBeCloseTo(1 / 24, 10)
  })

  it('is 52/12 for a weekly rule and 26/12 every 2 weeks', () => {
    expect(monthlyOccurrenceFactor('RRULE:FREQ=WEEKLY;INTERVAL=1')).toBeCloseTo(52 / 12, 10)
    expect(monthlyOccurrenceFactor('RRULE:FREQ=WEEKLY;INTERVAL=2')).toBeCloseTo(26 / 12, 10)
  })

  it('is 365/12 for a daily rule', () => {
    expect(monthlyOccurrenceFactor('RRULE:FREQ=DAILY;INTERVAL=1')).toBeCloseTo(365 / 12, 10)
  })

  it('is case-insensitive', () => {
    expect(monthlyOccurrenceFactor('rrule:freq=yearly;interval=1')).toBeCloseTo(1 / 12, 10)
  })

  it('falls back to monthly (1) for a missing or unknown rule', () => {
    expect(monthlyOccurrenceFactor(null)).toBe(1)
    expect(monthlyOccurrenceFactor(undefined)).toBe(1)
    expect(monthlyOccurrenceFactor('')).toBe(1)
    expect(monthlyOccurrenceFactor('RRULE:FREQ=HOURLY')).toBe(1)
    expect(monthlyOccurrenceFactor('garbage')).toBe(1)
  })

  it('treats INTERVAL=0 as 1 (never divides by zero)', () => {
    expect(monthlyOccurrenceFactor('RRULE:FREQ=MONTHLY;INTERVAL=0')).toBe(1)
  })
})

describe('toMonthlyAmount', () => {
  it('keeps a monthly bill as is', () => {
    expect(toMonthlyAmount(1000, 'RRULE:FREQ=MONTHLY;INTERVAL=1')).toBe(1000)
  })

  it('spreads a yearly 1,200 bill to 100 a month', () => {
    expect(toMonthlyAmount(1200, 'RRULE:FREQ=YEARLY;INTERVAL=1')).toBe(100)
  })

  it('spreads a quarterly 300 bill to 100 a month', () => {
    expect(toMonthlyAmount(300, 'RRULE:FREQ=MONTHLY;INTERVAL=3')).toBe(100)
  })

  it('scales a weekly 100 bill to 433.33 a month (rounded to cents)', () => {
    expect(toMonthlyAmount(100, 'RRULE:FREQ=WEEKLY;INTERVAL=1')).toBe(433.33)
  })

  it('scales a daily 10 bill to 304.17 a month', () => {
    expect(toMonthlyAmount(10, 'RRULE:FREQ=DAILY;INTERVAL=1')).toBe(304.17)
  })

  it('rounds a yearly amount that does not divide evenly', () => {
    expect(toMonthlyAmount(100, 'RRULE:FREQ=YEARLY;INTERVAL=1')).toBe(8.33)
  })

  it('keeps the amount for a recurring bill without a parsable rule', () => {
    expect(toMonthlyAmount(49.99, null)).toBe(49.99)
  })

  it('returns 0 for a zero amount', () => {
    expect(toMonthlyAmount(0, 'RRULE:FREQ=WEEKLY;INTERVAL=1')).toBe(0)
  })
})
