import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSend } = vi.hoisted(() => ({
  mockSend: vi.fn(),
}))

// Resend is instantiated with `new`, so the mock is a class whose instances
// expose the same `emails.send` the service calls.
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: mockSend }
  },
}))

import {
  DEFAULT_EMAIL_FROM,
  getEmailFrom,
  sendGoalMilestoneEmail,
  sendPasswordResetEmail,
  sendPaymentReminderEmail,
  sendVerificationEmail,
} from './email'

const ORIGINAL_ENV = {
  EMAIL_FROM: process.env.EMAIL_FROM,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
}

const restoreEnv = (key: keyof typeof ORIGINAL_ENV) => {
  const value = ORIGINAL_ENV[key]
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

beforeEach(() => {
  vi.clearAllMocks()
  mockSend.mockResolvedValue({ data: { id: 'email-1' }, error: null })
  process.env.RESEND_API_KEY = 're_test_key'
  delete process.env.EMAIL_FROM
})

afterEach(() => {
  restoreEnv('EMAIL_FROM')
  restoreEnv('RESEND_API_KEY')
})

describe('getEmailFrom', () => {
  it('returns EMAIL_FROM when it is set', () => {
    process.env.EMAIL_FROM = 'ExtraTracker <noreply@example.com>'

    expect(getEmailFrom()).toBe('ExtraTracker <noreply@example.com>')
  })

  it('falls back to the Resend test sender when EMAIL_FROM is unset', () => {
    expect(getEmailFrom()).toBe(DEFAULT_EMAIL_FROM)
    expect(DEFAULT_EMAIL_FROM).toBe('ExtraTracker <onboarding@resend.dev>')
  })

  it('falls back when EMAIL_FROM is blank', () => {
    process.env.EMAIL_FROM = '   '

    expect(getEmailFrom()).toBe(DEFAULT_EMAIL_FROM)
  })

  it('trims surrounding whitespace', () => {
    process.env.EMAIL_FROM = '  noreply@example.com  '

    expect(getEmailFrom()).toBe('noreply@example.com')
  })
})

describe('email senders use EMAIL_FROM', () => {
  const FROM = 'ExtraTracker <noreply@example.com>'

  it('password reset email is sent from EMAIL_FROM', async () => {
    process.env.EMAIL_FROM = FROM

    const result = await sendPasswordResetEmail({
      email: 'user@example.com',
      code: '123456',
    })

    expect(result.success).toBe(true)
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ from: FROM, to: ['user@example.com'] })
    )
  })

  it('verification email is sent from EMAIL_FROM', async () => {
    process.env.EMAIL_FROM = FROM

    await sendVerificationEmail({ email: 'user@example.com', code: '654321' })

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ from: FROM })
    )
  })

  it('payment reminder email is sent from EMAIL_FROM', async () => {
    process.env.EMAIL_FROM = FROM

    await sendPaymentReminderEmail({
      email: 'user@example.com',
      expenseTitle: 'Rent',
      amount: 1200,
      currency: 'GEL',
      dueDate: new Date(2026, 0, 5),
      daysUntilDue: -3,
    })

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ from: FROM })
    )
  })

  it('goal milestone email is sent from EMAIL_FROM', async () => {
    process.env.EMAIL_FROM = FROM

    await sendGoalMilestoneEmail({
      email: 'user@example.com',
      subject: 'Goal reached',
      heading: 'Congratulations',
      body: 'You reached your goal.',
    })

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ from: FROM })
    )
  })

  it('keeps the Resend test sender when EMAIL_FROM is not configured', async () => {
    await sendPasswordResetEmail({ email: 'user@example.com', code: '123456' })

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'ExtraTracker <onboarding@resend.dev>' })
    )
  })

  it('does not call Resend at all without an API key (console fallback)', async () => {
    delete process.env.RESEND_API_KEY
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    const result = await sendPasswordResetEmail({
      email: 'user@example.com',
      code: '123456',
    })

    expect(result.success).toBe(true)
    expect(mockSend).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })
})
