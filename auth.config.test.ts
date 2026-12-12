import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuthorizeCredentials } = vi.hoisted(() => ({ mockAuthorizeCredentials: vi.fn() }))

vi.mock('@/lib/auth/verify-credentials', () => ({ authorizeCredentials: mockAuthorizeCredentials }))

import { authConfig } from './auth.config'

type AuthorizedArgs = Parameters<NonNullable<typeof authConfig.callbacks.authorized>>[0]

function authorized(pathname: string, signedIn: boolean) {
  return authConfig.callbacks.authorized({
    auth: signedIn ? { user: { id: 'u1' }, expires: '' } : null,
    request: { nextUrl: new URL(`http://localhost${pathname}`) },
  } as unknown as AuthorizedArgs)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('authConfig', () => {
  it('runs every credentials sign-in through authorizeCredentials', async () => {
    const provider = authConfig.providers.find(
      (p) => typeof p !== 'function' && p.id === 'credentials'
    ) as unknown as { options: { authorize: (c: unknown, r: Request) => Promise<unknown> } }
    const request = new Request('http://localhost/api/auth/callback/credentials', { method: 'POST' })
    mockAuthorizeCredentials.mockResolvedValue({ id: 'u1' })

    await expect(provider.options.authorize({ email: 'a', password: 'b' }, request)).resolves.toEqual({ id: 'u1' })
    expect(mockAuthorizeCredentials).toHaveBeenCalledWith({ email: 'a', password: 'b' }, request)
  })

  it('protects private routes in the proxy callback', () => {
    expect(authorized('/dashboard', false)).toBe(false)
    expect(authorized('/debts', false)).toBe(false)
    expect(authorized('/goals', false)).toBe(false)
    expect(authorized('/dashboard', true)).toBe(true)
    expect(authorized('/', false)).toBe(true)
    expect(authorized('/login', false)).toBe(true)
  })
})
