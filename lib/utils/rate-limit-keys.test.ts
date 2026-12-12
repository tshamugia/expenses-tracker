import { describe, expect, it } from 'vitest'
import { clientIpFromHeaders, normalizeEmailKey } from './rate-limit-keys'

describe('clientIpFromHeaders', () => {
  it('takes the right-most X-Forwarded-For hop (appended by the proxy)', () => {
    expect(clientIpFromHeaders(new Headers({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2,3.3.3.3' }))).toBe('3.3.3.3')
    expect(clientIpFromHeaders(new Headers({ 'x-forwarded-for': '4.4.4.4' }))).toBe('4.4.4.4')
  })

  it('ignores empty hops and whitespace', () => {
    expect(clientIpFromHeaders(new Headers({ 'x-forwarded-for': ' 5.5.5.5 , ' }))).toBe('5.5.5.5')
  })

  it('falls back to X-Real-IP, then "unknown"', () => {
    expect(clientIpFromHeaders(new Headers({ 'x-forwarded-for': ' , ', 'x-real-ip': '6.6.6.6' }))).toBe('6.6.6.6')
    expect(clientIpFromHeaders(new Headers({ 'x-real-ip': '7.7.7.7' }))).toBe('7.7.7.7')
    expect(clientIpFromHeaders(new Headers())).toBe('unknown')
  })
})

describe('normalizeEmailKey', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmailKey('  Me@Example.COM ')).toBe('me@example.com')
  })
})
