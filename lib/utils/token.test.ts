import { describe, expect, it } from 'vitest'
import { generateSixDigitCode, hashCode } from './token'

describe('generateSixDigitCode', () => {
  it('always returns six digits', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateSixDigitCode()).toMatch(/^[1-9]\d{5}$/)
    }
  })
})

describe('hashCode', () => {
  it('is deterministic, hex and never the code itself', () => {
    const h = hashCode('123456')
    expect(h).toBe(hashCode('123456'))
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(h).not.toContain('123456')
  })

  it('ignores surrounding whitespace and differs per code', () => {
    expect(hashCode(' 123456 ')).toBe(hashCode('123456'))
    expect(hashCode('123456')).not.toBe(hashCode('123457'))
  })
})
