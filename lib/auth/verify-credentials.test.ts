import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockCompare } = vi.hoisted(() => ({
  mockPrisma: { user: { findUnique: vi.fn() } },
  mockCompare: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('bcryptjs', () => ({ compare: mockCompare }))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock('next-auth', () => {
  class AuthError extends Error {}
  class CredentialsSignin extends AuthError {
    code = 'credentials'
  }
  return { AuthError, CredentialsSignin }
})

import { RATE_LIMIT_LOGIN } from '@/lib/constants/app-config'
import {
  authorizeCredentials,
  CREDENTIALS_ERROR_CODES,
  EmailNotVerifiedError,
  LoginRateLimitedError,
  loginRateLimitKey,
} from './verify-credentials'

const VERIFIED = {
  id: 'u1',
  email: 'me@example.com',
  name: 'Me',
  image: null,
  password: 'hash',
  emailVerified: new Date('2026-01-01'),
}

let ipCounter = 0
/** A fresh client address per test keeps the shared in-memory limiter isolated. */
function requestFrom(ip: string, spoofed?: string): Request {
  return new Request('http://localhost/api/auth/callback/credentials', {
    method: 'POST',
    headers: { 'x-forwarded-for': spoofed ? `${spoofed}, ${ip}` : ip },
  })
}
function freshIp(): string {
  ipCounter += 1
  return `198.51.100.${ipCounter}`
}

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma.user.findUnique.mockResolvedValue(VERIFIED)
  mockCompare.mockResolvedValue(true)
})

describe('authorizeCredentials', () => {
  it('returns the user (without password) for a verified account', async () => {
    const user = await authorizeCredentials({ email: 'me@example.com', password: 'pw' }, requestFrom(freshIp()))
    expect(user).toEqual({ id: 'u1', email: 'me@example.com', name: 'Me', image: null })
  })

  it('returns null for missing or non-string credentials', async () => {
    expect(await authorizeCredentials({ email: 'me@example.com' }, requestFrom(freshIp()))).toBeNull()
    expect(await authorizeCredentials({ email: ['x'], password: 'pw' }, requestFrom(freshIp()))).toBeNull()
    expect(await authorizeCredentials(undefined)).toBeNull()
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled()
  })

  it('returns null for an unknown account, a password-less account or a wrong password', async () => {
    mockPrisma.user.findUnique.mockResolvedValueOnce(null)
    expect(await authorizeCredentials({ email: 'x@example.com', password: 'pw' }, requestFrom(freshIp()))).toBeNull()
    mockPrisma.user.findUnique.mockResolvedValueOnce({ ...VERIFIED, password: null })
    expect(await authorizeCredentials({ email: 'me@example.com', password: 'pw' }, requestFrom(freshIp()))).toBeNull()
    mockCompare.mockResolvedValueOnce(false)
    expect(await authorizeCredentials({ email: 'me@example.com', password: 'bad' }, requestFrom(freshIp()))).toBeNull()
  })

  it('refuses an unverified account with a distinct code, but only after the password matched', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...VERIFIED, emailVerified: null })
    const attempt = authorizeCredentials({ email: 'me@example.com', password: 'pw' }, requestFrom(freshIp()))
    await expect(attempt).rejects.toBeInstanceOf(EmailNotVerifiedError)
    await expect(
      authorizeCredentials({ email: 'me@example.com', password: 'pw' }, requestFrom(freshIp()))
    ).rejects.toMatchObject({ code: CREDENTIALS_ERROR_CODES.emailNotVerified })

    mockCompare.mockResolvedValueOnce(false)
    expect(await authorizeCredentials({ email: 'me@example.com', password: 'bad' }, requestFrom(freshIp()))).toBeNull()
  })

  it('rate-limits per client + normalised email, before touching the database', async () => {
    const ip = freshIp()
    for (let i = 0; i < RATE_LIMIT_LOGIN.limit; i++) {
      // Case/whitespace variants share one bucket.
      const email = i % 2 ? ' ME@example.com ' : 'me@example.com'
      mockCompare.mockResolvedValueOnce(false)
      expect(await authorizeCredentials({ email, password: 'guess' }, requestFrom(ip))).toBeNull()
    }
    mockPrisma.user.findUnique.mockClear()

    await expect(
      authorizeCredentials({ email: 'Me@Example.com', password: 'pw' }, requestFrom(ip))
    ).rejects.toBeInstanceOf(LoginRateLimitedError)
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled()
  })

  it('a successful sign-in does not reset the attempt budget', async () => {
    const ip = freshIp()
    for (let i = 0; i < RATE_LIMIT_LOGIN.limit; i++) {
      // Alternate guesses with valid logins.
      if (i % 2) mockCompare.mockResolvedValueOnce(false)
      await authorizeCredentials({ email: 'me@example.com', password: 'x' }, requestFrom(ip))
    }
    await expect(
      authorizeCredentials({ email: 'me@example.com', password: 'pw' }, requestFrom(ip))
    ).rejects.toMatchObject({ code: CREDENTIALS_ERROR_CODES.rateLimited })
  })

  it('keys on the right-most X-Forwarded-For hop, so a spoofed prefix does not help', async () => {
    const ip = freshIp()
    for (let i = 0; i < RATE_LIMIT_LOGIN.limit; i++) {
      mockCompare.mockResolvedValueOnce(false)
      await authorizeCredentials({ email: 'me@example.com', password: 'guess' }, requestFrom(ip, `10.0.0.${i}`))
    }
    await expect(
      authorizeCredentials({ email: 'me@example.com', password: 'guess' }, requestFrom(ip, '10.9.9.9'))
    ).rejects.toBeInstanceOf(LoginRateLimitedError)
  })
})

describe('loginRateLimitKey', () => {
  it('normalises the email', () => {
    expect(loginRateLimitKey('1.2.3.4', '  A@B.com ')).toBe('login:1.2.3.4:a@b.com')
  })
})
