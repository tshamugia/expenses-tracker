import { afterEach, describe, expect, it, vi } from 'vitest'
import { isAuthorizedCronRequest } from './auth'

const req = (authorization?: string) => ({
  headers: new Headers(authorization ? { authorization } : {}),
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('isAuthorizedCronRequest', () => {
  it('is open outside production', () => {
    vi.stubEnv('NODE_ENV', 'test')
    expect(isAuthorizedCronRequest(req())).toBe(true)
  })

  it('requires the secret in production', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('CRON_SECRET', 's3cret')

    expect(isAuthorizedCronRequest(req('Bearer s3cret'))).toBe(true)
    expect(isAuthorizedCronRequest(req('s3cret'))).toBe(true) // bare secret, as before
    expect(isAuthorizedCronRequest(req('Bearer wrong'))).toBe(false)
    expect(isAuthorizedCronRequest(req())).toBe(false)
  })

  it('fails closed in production when no secret is configured', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('CRON_SECRET', '')

    expect(isAuthorizedCronRequest(req('Bearer '))).toBe(false)
    expect(isAuthorizedCronRequest(req())).toBe(false)
  })
})
