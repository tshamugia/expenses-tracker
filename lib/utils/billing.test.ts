import { afterEach, describe, expect, it, vi } from 'vitest'
import { isBillingEnabled } from './billing'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('isBillingEnabled', () => {
  it('is off when BILLING_ENABLED is unset', () => {
    vi.stubEnv('BILLING_ENABLED', undefined)
    expect(isBillingEnabled()).toBe(false)
  })

  it.each(['true', 'TRUE', '1', 'yes', 'on', ' true '])('is on for %j', (value) => {
    vi.stubEnv('BILLING_ENABLED', value)
    expect(isBillingEnabled()).toBe(true)
  })

  it.each(['', 'false', '0', 'no', 'off', 'enabled?'])('is off for %j', (value) => {
    vi.stubEnv('BILLING_ENABLED', value)
    expect(isBillingEnabled()).toBe(false)
  })
})
