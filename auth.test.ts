import { beforeEach, describe, expect, it, vi } from 'vitest'

type JwtCallback = (params: Record<string, unknown>) => Promise<Record<string, unknown> | null>

const { captured, mockPrisma } = vi.hoisted(() => ({
  captured: { config: undefined as undefined | { callbacks: { jwt: JwtCallback } } },
  mockPrisma: { user: { findUnique: vi.fn() } },
}))

vi.mock('next-auth', () => ({
  default: (config: { callbacks: { jwt: JwtCallback } }) => {
    captured.config = config
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }
  },
}))
vi.mock('@auth/prisma-adapter', () => ({ PrismaAdapter: vi.fn(() => ({})) }))
vi.mock('./auth.config', () => ({ authConfig: { callbacks: {} } }))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import './auth'

const jwt = (params: Record<string, unknown>) => captured.config!.callbacks.jwt(params)

const CHANGED_AT = new Date('2026-12-01T10:00:00.000Z')
const dbUser = (passwordChangedAt: Date | null) => ({
  id: 'user-1',
  email: 'me@example.com',
  name: 'Me',
  image: null,
  hasSetPassword: true,
  passwordChangedAt,
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('jwt callback', () => {
  it('records the password generation at sign-in', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(CHANGED_AT))
    const token = await jwt({ token: {}, user: { id: 'user-1' }, account: { provider: 'credentials' } })
    expect(token).toMatchObject({ id: 'user-1', passwordChangedAt: CHANGED_AT.getTime(), provider: 'credentials' })
  })

  it('keeps a session signed in after the last password change', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(CHANGED_AT))
    const token = await jwt({ token: { id: 'user-1', passwordChangedAt: CHANGED_AT.getTime() } })
    expect(token).not.toBeNull()
  })

  it('ends a session signed in before the password was changed', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(CHANGED_AT))
    expect(await jwt({ token: { id: 'user-1', passwordChangedAt: CHANGED_AT.getTime() - 1 } })).toBeNull()
    // Tokens issued before this field existed carry no value at all.
    expect(await jwt({ token: { id: 'user-1' } })).toBeNull()
  })

  it('does not end a client-requested update of a stale session', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(CHANGED_AT))
    const token = await jwt({ token: { id: 'user-1', passwordChangedAt: 0 }, trigger: 'update', session: { passwordChangedAt: Date.now() } })
    expect(token).toBeNull()
  })

  it('keeps existing sessions of users who never changed their password', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(null))
    expect(await jwt({ token: { id: 'user-1' } })).not.toBeNull()
  })

  it('ends the session when the account is gone', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null)
    expect(await jwt({ token: { id: 'user-1', passwordChangedAt: 0 } })).toBeNull()
  })

  it('refreshes profile fields from the database', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...dbUser(null), email: 'new@example.com', name: 'New' })
    const token = await jwt({ token: { id: 'user-1', email: 'old@example.com', name: 'Old' } })
    expect(token).toMatchObject({ email: 'new@example.com', name: 'New' })
  })
})

describe('jwt callback — avatar', () => {
  const UPDATED_AT = new Date('2026-12-10T08:00:00.000Z')

  it('keeps a stored data-URL avatar out of the token (short versioned URL instead)', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...dbUser(null),
      image: `data:image/webp;base64,${'A'.repeat(40_000)}`,
      updatedAt: UPDATED_AT,
    })
    const token = await jwt({ token: { id: 'user-1' } })
    expect(token?.picture).toBe(`/api/user/avatar?v=${UPDATED_AT.getTime()}`)
  })

  it('keeps an OAuth provider avatar URL as it is', async () => {
    const url = 'https://lh3.googleusercontent.com/a/photo'
    mockPrisma.user.findUnique.mockResolvedValue({ ...dbUser(null), image: url, updatedAt: UPDATED_AT })
    const token = await jwt({ token: { id: 'user-1' } })
    expect(token?.picture).toBe(url)
  })
})
