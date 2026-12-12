import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

/**
 * Generate a 6-digit numeric code (used for email verification and password reset).
 * Uses the CSPRNG: Math.random() output is predictable.
 */
export function generateSixDigitCode(): string {
  return randomInt(100000, 1000000).toString()
}

/**
 * One-way hash of a short-lived code, so a database read doesn't reveal codes
 * that are still valid. Codes are compared by hashing the user's input.
 */
export function hashCode(code: string): string {
  return createHash('sha256').update(code.trim()).digest('hex')
}

/**
 * Salted variant of hashCode, stored as "<salt>.<hash>". The salt keeps two
 * equal codes from producing the same stored value (the column is unique).
 */
export function hashCodeWithSalt(code: string, salt: string = randomBytes(16).toString('hex')): string {
  const digest = createHash('sha256').update(`${salt}:${code.trim()}`).digest('hex')
  return `${salt}.${digest}`
}

/** Constant-time check of a code against a value from hashCodeWithSalt. */
export function verifySaltedCode(code: string, stored: string): boolean {
  const [salt, digest] = stored.split('.')
  if (!salt || !digest) return false
  const expected = Buffer.from(hashCodeWithSalt(code, salt).split('.')[1], 'hex')
  const actual = Buffer.from(digest, 'hex')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}
