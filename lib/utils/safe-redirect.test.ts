import { describe, expect, it } from 'vitest'
import { safeInternalPath } from './safe-redirect'

describe('safeInternalPath', () => {
  it('keeps same-origin paths (with query strings)', () => {
    expect(safeInternalPath('/oauth/authorize?client_id=1&state=x')).toBe('/oauth/authorize?client_id=1&state=x')
    expect(safeInternalPath('/settings')).toBe('/settings')
  })

  it('falls back for anything that could leave the origin', () => {
    expect(safeInternalPath(null)).toBe('/dashboard')
    expect(safeInternalPath('')).toBe('/dashboard')
    expect(safeInternalPath('https://evil.com')).toBe('/dashboard')
    expect(safeInternalPath('//evil.com/x')).toBe('/dashboard')
    expect(safeInternalPath('/\\evil.com')).toBe('/dashboard')
    expect(safeInternalPath('javascript:alert(1)')).toBe('/dashboard')
    expect(safeInternalPath('/ok\r\nLocation: x', '/home')).toBe('/home')
  })
  it('rejects control characters and backslashes, raw or percent-encoded', () => {
    for (const bad of [
      '/\t/evil.com',
      '/%09/evil.com',
      '/%0a/evil.com',
      '/%0D%0A/evil.com',
      '/\\evil.com',
      '/%5Cevil.com',
      '/%5c%5cevil.com',
      '/x\u0000y',
      '/%00',
      '/%2F/evil.com',
      '/%2f%2fevil.com',
      '/ok%7f',
    ]) {
      expect(safeInternalPath(bad), JSON.stringify(bad)).toBe('/dashboard')
    }
  })

  it('rejects malformed percent-encoding', () => {
    expect(safeInternalPath('/%E0%A4%A')).toBe('/dashboard')
  })

  it('keeps ordinary encoded paths and queries', () => {
    expect(safeInternalPath('/expenses?q=a%20b')).toBe('/expenses?q=a%20b')
    expect(safeInternalPath('/oauth/authorize?redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb')).toBe(
      '/oauth/authorize?redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb'
    )
  })
})
