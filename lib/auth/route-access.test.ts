import { readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isAuthorizedPath, matchesRoute, PROTECTED_ROUTES } from './route-access'

describe('matchesRoute', () => {
  it('matches "/" exactly', () => {
    expect(matchesRoute('/', '/')).toBe(true)
    expect(matchesRoute('/dashboard', '/')).toBe(false)
  })

  it('matches a route and its sub-paths, not look-alike prefixes', () => {
    expect(matchesRoute('/plan', '/plan')).toBe(true)
    expect(matchesRoute('/plan/2026-09', '/plan')).toBe(true)
    expect(matchesRoute('/planner', '/plan')).toBe(false)
    expect(matchesRoute('/login-help', '/login')).toBe(false)
  })
})

describe('isAuthorizedPath', () => {
  it('protects every private route (and its sub-paths) when signed out', () => {
    for (const route of PROTECTED_ROUTES) {
      expect(isAuthorizedPath(route, false), route).toBe(false)
      expect(isAuthorizedPath(`${route}/some/child`, false), route).toBe(false)
      expect(isAuthorizedPath(route, true), route).toBe(true)
    }
  })

  it('protects /debts and /goals', () => {
    expect(isAuthorizedPath('/debts', false)).toBe(false)
    expect(isAuthorizedPath('/goals/abc', false)).toBe(false)
  })

  it('does not treat "/" as a prefix that makes everything public', () => {
    expect(isAuthorizedPath('/', false)).toBe(true)
    expect(isAuthorizedPath('/dashboard', false)).toBe(false)
  })

  it('keeps public pages open', () => {
    for (const p of ['/login', '/forgot-password', '/reset-password', '/verify-email', '/verify-email/x']) {
      expect(isAuthorizedPath(p, false), p).toBe(true)
    }
  })

  it('requires a session for /set-password', () => {
    expect(isAuthorizedPath('/set-password', false)).toBe(false)
    expect(isAuthorizedPath('/set-password', true)).toBe(true)
  })

  it('leaves OAuth, discovery, PWA and static paths to their own handlers', () => {
    for (const p of [
      '/oauth/authorize',
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource/api/mcp',
      '/manifest.webmanifest',
      '/sw.js',
      '/offline.html',
      '/favicon.ico',
      '/icons/icon-192.svg',
    ]) {
      expect(isAuthorizedPath(p, false), p).toBe(true)
    }
  })

  it('lists every top-level folder under app/(private)', () => {
    const dir = path.resolve(__dirname, '../../app/(private)')
    const folders = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_') && !entry.name.startsWith('('))
      .map((entry) => `/${entry.name}`)
    expect(folders.length).toBeGreaterThan(0)
    for (const folder of folders) {
      expect(PROTECTED_ROUTES as readonly string[], `${folder} is missing from PROTECTED_ROUTES`).toContain(folder)
    }
  })
})
