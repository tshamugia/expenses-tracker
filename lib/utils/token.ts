import { createHash, randomInt } from 'node:crypto'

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
