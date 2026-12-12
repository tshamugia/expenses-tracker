import { describe, expect, it } from 'vitest'
import { categorize, deriveRule, normalizePattern, sortRules, type RuleLike } from './categorizer'

const rule = (id: string, pattern: string, categoryId: string, hitCount = 0, createdAt?: Date): RuleLike => ({
  id,
  pattern,
  categoryId,
  hitCount,
  createdAt,
})

describe('categorize', () => {
  it('matches a case-insensitive substring of the description', () => {
    expect(categorize('Pos - Goodwill Vake, Tbilisi', [rule('r1', 'GOODWILL', 'food')])).toEqual({
      categoryId: 'food',
      ruleId: 'r1',
    })
    expect(categorize('WOLT   TBILISI', [rule('r1', 'wolt tbilisi', 'delivery')])?.ruleId).toBe('r1')
  })

  it('returns null when no rule matches (→ review queue)', () => {
    expect(categorize('SPAR', [rule('r1', 'GOODWILL', 'food')])).toBeNull()
    expect(categorize('SPAR', [])).toBeNull()
  })

  it('prefers the higher hitCount when two rules match', () => {
    const rules = [rule('low', 'GOODWILL', 'food', 1), rule('high', 'VAKE', 'other', 7)]
    expect(categorize('GOODWILL VAKE', rules)?.ruleId).toBe('high')
  })

  it('breaks ties by the longer (more specific) pattern, then the older rule', () => {
    expect(categorize('APPLE.COM/BILL', [rule('a', 'APPLE', 'x'), rule('b', 'APPLE.COM', 'y')])?.ruleId).toBe('b')
    const older = rule('old', 'ABCD', 'x', 0, new Date('2026-01-01'))
    const newer = rule('new', 'BCDE', 'y', 0, new Date('2026-06-01'))
    expect(sortRules([newer, older]).map((r) => r.id)).toEqual(['old', 'new'])
  })

  it('ignores patterns shorter than 3 characters', () => {
    expect(categorize('GE TBILISI', [rule('r1', 'GE', 'x')])).toBeNull()
  })
})

describe('deriveRule', () => {
  it.each([
    ['SHOP GOODWILL TBILISI 12/08', 'GOODWILL'],
    ['POS - WOLT, TBILISI 4417****1234', 'WOLT'],
    ['NETFLIX.COM', 'NETFLIX.COM'],
    ['BP VAKE 05', 'BP VAKE'],
    ['გადახდა - SPAR', 'SPAR'],
    ['შპს ნიკორა 0412', 'ნიკორა'],
    ['Purchase: Yandex.Go ride 2026-11-02', 'YANDEX.GO'],
  ])('%s → %s', (description, pattern) => {
    expect(deriveRule(description)).toEqual({ pattern })
  })

  it('falls back to the cleaned description when no word survives', () => {
    expect(deriveRule('POS 1234 TBILISI')).toEqual({ pattern: 'POS TBILISI' })
  })
})

describe('normalizePattern', () => {
  it('keeps Georgian letters as they are typed (no mtavruli capitals)', () => {
    expect(normalizePattern('ნიკორა vake')).toBe('ნიკორა VAKE')
    expect(categorize('ᲜᲘᲙᲝᲠᲐ 12', [rule('r1', 'ნიკორა', 'food')])?.ruleId).toBe('r1')
  })

  it('upper-cases, trims and rejects short patterns', () => {
    expect(normalizePattern('  goodwill  vake ')).toBe('GOODWILL VAKE')
    expect(normalizePattern('ab')).toBeNull()
    expect(normalizePattern('x'.repeat(100))).toHaveLength(60)
  })
})
