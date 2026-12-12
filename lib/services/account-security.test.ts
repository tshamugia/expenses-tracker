import { describe, expect, it } from 'vitest'
import { isSessionStale } from './account-security'

describe('isSessionStale', () => {
  const changed = new Date('2026-12-01T10:00:00.000Z')

  it('is false when the password was never changed', () => {
    expect(isSessionStale(undefined, null)).toBe(false)
    expect(isSessionStale(0, null)).toBe(false)
  })

  it('is false for a session signed in at or after the change', () => {
    expect(isSessionStale(changed.getTime(), changed)).toBe(false)
  })

  it('is true for a session signed in before the change', () => {
    expect(isSessionStale(changed.getTime() - 1, changed)).toBe(true)
    expect(isSessionStale(undefined, changed)).toBe(true)
  })
})
