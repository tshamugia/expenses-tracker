/**
 * Self-learning categorisation for statement import (Phase 6A §4.2). Pure —
 * safe to import from client components (the review screen pre-fills the
 * learnt pattern with deriveRule).
 *
 * A rule is a case-insensitive substring of the bank's description mapped to
 * a category. Rules are tried by hitCount (most used first), then longer
 * patterns first (more specific), then oldest first; the first match wins.
 */

export interface RuleLike {
  id: string
  pattern: string
  categoryId: string
  hitCount: number
  createdAt?: Date
}

export const MIN_PATTERN_LENGTH = 3
export const MAX_PATTERN_LENGTH = 60

/**
 * Upper-case, whitespace collapsed — how descriptions and patterns are
 * compared. Georgian stays in ordinary (mkhedruli) letters: toUpperCase would
 * turn it into rarely used mtavruli capitals, which then show in the UI.
 */
export function normalizeForMatch(text: string): string {
  return text
    .replace(/[^\u10A0-\u10FF\u1C90-\u1CBF]+/g, (m) => m.toUpperCase())
    .replace(/[\u1C90-\u1CBF]/g, (c) => c.toLowerCase())
    .replace(/\s+/g, ' ')
    .trim()
}

/** Clean a pattern the user typed; null when it is too short to be safe. */
export function normalizePattern(pattern: string): string | null {
  const p = normalizeForMatch(pattern).slice(0, MAX_PATTERN_LENGTH)
  return p.length >= MIN_PATTERN_LENGTH ? p : null
}

export function sortRules<T extends RuleLike>(rules: T[]): T[] {
  return [...rules].sort(
    (a, b) =>
      b.hitCount - a.hitCount ||
      b.pattern.length - a.pattern.length ||
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0)
  )
}

/** The rule that categorises this description, or null (→ review queue). */
export function categorize<T extends RuleLike>(
  description: string,
  rules: T[]
): { categoryId: string; ruleId: string } | null {
  const text = normalizeForMatch(description)
  for (const rule of sortRules(rules)) {
    const pattern = normalizeForMatch(rule.pattern)
    if (pattern.length >= MIN_PATTERN_LENGTH && text.includes(pattern)) {
      return { categoryId: rule.categoryId, ruleId: rule.id }
    }
  }
  return null
}

/**
 * Words that say nothing about the merchant: payment-channel prefixes,
 * company forms, places. Upper-case.
 */
const STOP_WORDS = new Set([
  'POS', 'PURCHASE', 'PAYMENT', 'PAY', 'CARD', 'SHOP', 'STORE', 'MARKET', 'ONLINE', 'TRANSACTION',
  'TRANSFER', 'DEBIT', 'CREDIT', 'VISA', 'MASTERCARD', 'MAESTRO', 'MC', 'CONTACTLESS',
  'LLC', 'LTD', 'INC', 'JSC', 'SHPS', 'SPS', 'THE', 'AND', 'FOR', 'FROM', 'WWW',
  'TBILISI', 'GEORGIA', 'GEO', 'GE', 'BATUMI', 'KUTAISI', 'RUSTAVI',
  'შპს', 'სს', 'გადახდა', 'ბარათით', 'ოპერაცია', 'შეძენა', 'თბილისი', 'ბათუმი', 'საქართველო',
])

/**
 * Suggest a rule pattern from a bank description: the first meaningful
 * merchant word, with digits (dates, card masks, amounts, ids), punctuation
 * and generic words removed. "SHOP GOODWILL TBILISI 12/08" → "GOODWILL".
 * A very short first word keeps the next one ("BP" + "VAKE"). Falls back to
 * the cleaned description. The user can edit the pattern before saving.
 */
export function deriveRule(description: string): { pattern: string } {
  const tokens = normalizeForMatch(description)
    .split(/[\s,;:/\\|*()[\]"'#+=_-]+/)
    .map((t) => t.replace(/^[.]+|[.]+$/g, ''))
    .filter((t) => t.length > 0 && !/\d/.test(t) && !STOP_WORDS.has(t))

  const meaningful = tokens.filter((t) => t.length >= 2)
  let pattern = ''
  if (meaningful.length > 0) {
    pattern = meaningful[0]
    if (pattern.length < 4 && meaningful[1]) pattern = `${pattern} ${meaningful[1]}`
  }
  if (pattern.length < MIN_PATTERN_LENGTH) {
    pattern = normalizeForMatch(description).replace(/\d+/g, ' ').replace(/\s+/g, ' ').trim()
  }
  return { pattern: pattern.slice(0, MAX_PATTERN_LENGTH) }
}
