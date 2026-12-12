import { afterEach, describe, expect, it, vi } from 'vitest'
import { devOnlyGuard } from './dev-only'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('devOnlyGuard', () => {
  it('answers 404 in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const res = devOnlyGuard()
    expect(res?.status).toBe(404)
  })

  it('lets the request through outside production', () => {
    vi.stubEnv('NODE_ENV', 'development')
    expect(devOnlyGuard()).toBeNull()
  })
})
