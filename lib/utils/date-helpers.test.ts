import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ka } from 'date-fns/locale/ka'
import { formatExpenseDate, getNextDueDate, isOverdue, toDateInputValue } from './date-helpers'

const MONTHLY = 'RRULE:FREQ=MONTHLY;INTERVAL=1'
const YEARLY = 'RRULE:FREQ=YEARLY;INTERVAL=1'

describe('getNextDueDate', () => {
  it('clamps the 31st to the end of a shorter month', () => {
    expect(getNextDueDate(new Date(2026, 0, 31), MONTHLY)).toEqual(new Date(2026, 1, 28))
  })

  it('without an anchor, a clamped date stays on the clamped day (legacy behaviour)', () => {
    expect(getNextDueDate(new Date(2026, 1, 28), MONTHLY)).toEqual(new Date(2026, 2, 28))
  })

  it('with an anchor day, returns to the original day after a short month', () => {
    expect(getNextDueDate(new Date(2026, 1, 28), MONTHLY, 31)).toEqual(new Date(2026, 2, 31))
    expect(getNextDueDate(new Date(2026, 2, 31), MONTHLY, 31)).toEqual(new Date(2026, 3, 30))
    expect(getNextDueDate(new Date(2026, 3, 30), MONTHLY, 31)).toEqual(new Date(2026, 4, 31))
  })

  it('anchors yearly rules too (Feb 29 → Feb 28 → Feb 29)', () => {
    expect(getNextDueDate(new Date(2028, 1, 29), YEARLY)).toEqual(new Date(2029, 1, 28))
    expect(getNextDueDate(new Date(2031, 1, 28), YEARLY, 29)).toEqual(new Date(2032, 1, 29))
  })

  it('ignores the anchor for daily and weekly rules', () => {
    expect(getNextDueDate(new Date(2026, 1, 28), 'RRULE:FREQ=WEEKLY;INTERVAL=1', 31)).toEqual(new Date(2026, 2, 7))
  })

  it('returns null for an unparsable rule', () => {
    expect(getNextDueDate(new Date(2026, 0, 31), null, 31)).toBeNull()
  })
})

// Issue #42 — the user's device is in Tbilisi (UTC+4); due dates from the form
// are stored as midnight UTC.
describe('day-granular dates in Tbilisi', () => {
  const originalTZ = process.env.TZ
  beforeEach(() => {
    process.env.TZ = 'Asia/Tbilisi'
  })
  afterEach(() => {
    if (originalTZ === undefined) delete process.env.TZ
    else process.env.TZ = originalTZ
  })

  // 2026-12-12 01:30 in Tbilisi is still 2026-12-11 in UTC
  const justAfterMidnight = new Date('2026-12-11T21:30:00Z')
  const evening = new Date('2026-12-12T19:00:00Z') // 23:00 in Tbilisi

  it('toDateInputValue gives the local day, not the UTC one', () => {
    expect(justAfterMidnight.toISOString().slice(0, 10)).toBe('2026-12-11') // the bug
    expect(toDateInputValue(justAfterMidnight)).toBe('2026-12-12')
    expect(toDateInputValue(evening)).toBe('2026-12-12')
  })

  it('toDateInputValue keeps a stored midnight-UTC due date on its day', () => {
    expect(toDateInputValue(new Date('2026-12-20T00:00:00.000Z'))).toBe('2026-12-20')
    expect(toDateInputValue('2026-12-20T00:00:00.000Z')).toBe('2026-12-20')
  })

  it('a payment due today is not overdue at any time of the day', () => {
    const dueToday = new Date('2026-12-12') // stored as 00:00 UTC = 04:00 Tbilisi
    expect(isOverdue(dueToday, justAfterMidnight)).toBe(false)
    expect(isOverdue(dueToday, new Date('2026-12-12T08:00:00Z'))).toBe(false)
    expect(isOverdue(dueToday, evening)).toBe(false)
  })

  it('a payment due yesterday is overdue; tomorrow is not', () => {
    expect(isOverdue(new Date('2026-12-11'), justAfterMidnight)).toBe(true)
    expect(isOverdue(new Date('2026-12-13'), evening)).toBe(false)
  })

  it('treats a missing date as not overdue and accepts serialized strings', () => {
    expect(isOverdue(null)).toBe(false)
    expect(isOverdue(undefined)).toBe(false)
    expect(isOverdue('2026-12-11T00:00:00.000Z', justAfterMidnight)).toBe(true)
  })
})

describe('formatExpenseDate', () => {
  it('defaults to English month names', () => {
    expect(formatExpenseDate(new Date(2024, 0, 15))).toBe('Jan 15, 2024')
  })

  it('uses the given date-fns locale', () => {
    expect(formatExpenseDate(new Date(2024, 0, 15), ka)).toContain('იან')
  })
})
