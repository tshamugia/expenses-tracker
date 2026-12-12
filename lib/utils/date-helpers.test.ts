import { describe, expect, it } from 'vitest'
import { getNextDueDate } from './date-helpers'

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
