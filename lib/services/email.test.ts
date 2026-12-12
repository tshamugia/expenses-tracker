import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSend, mockGetLocale } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  mockGetLocale: vi.fn(),
}))

// No request scope by default (like the cron): the default locale applies
vi.mock('next-intl/server', () => ({ getLocale: mockGetLocale }))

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
  escapeHtml,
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
  mockGetLocale.mockRejectedValue(new Error('No request scope'))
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

describe('sendPaymentReminderEmail — wording and locale', () => {
  const base = {
    email: 'user@example.com',
    userName: 'Giorgi',
    expenseTitle: 'Rent',
    amount: 1200,
    currency: 'GEL',
    dueDate: new Date(2026, 0, 5),
  }
  const sent = () => mockSend.mock.calls[0][0] as { subject: string; html: string }

  it('says "overdue" for a past due date instead of "Due in -3 days"', async () => {
    await sendPaymentReminderEmail({ ...base, daysUntilDue: -3 })

    expect(sent().subject).toBe('Payment Reminder: Rent - 3 days overdue')
    expect(sent().html).not.toContain('-3')
    expect(sent().html).toContain('This payment is past its due date:')
  })

  it('keeps the English upcoming wording by default', async () => {
    await sendPaymentReminderEmail({ ...base, daysUntilDue: 3 })

    expect(sent().subject).toBe('Payment Reminder: Rent - Due in 3 days')
    expect(sent().html).toContain('Hi Giorgi,')
    expect(sent().html).toContain('lang="en"')
  })

  it('is written in Georgian when the request locale is ka', async () => {
    mockGetLocale.mockResolvedValue('ka')

    await sendPaymentReminderEmail({ ...base, daysUntilDue: 1 })

    expect(sent().subject).toBe('გადახდის შეხსენება: Rent - ვადა ხვალ იწურება!')
    expect(sent().html).toContain('გამარჯობა, Giorgi!')
    expect(sent().html).toContain('lang="ka"')
    expect(sent().html).not.toContain('Payment Reminder')
  })

  it('escapes the expense title and name in the HTML', async () => {
    await sendPaymentReminderEmail({
      ...base,
      userName: '<b>G</b>',
      expenseTitle: 'Rent <script>',
      daysUntilDue: 3,
    })

    expect(sent().html).toContain('Rent &lt;script&gt;')
    expect(sent().html).toContain('&lt;b&gt;G&lt;/b&gt;')
    expect(sent().html).not.toContain('<script>')
  })
})

describe('sendGoalMilestoneEmail — greeting locale', () => {
  it('greets in Georgian when the request locale is ka', async () => {
    mockGetLocale.mockResolvedValue('ka')

    await sendGoalMilestoneEmail({
      email: 'user@example.com',
      userName: 'Giorgi',
      subject: 's',
      heading: 'h',
      body: 'b',
    })

    expect((mockSend.mock.calls[0][0] as { html: string }).html).toContain(
      'გამარჯობა, Giorgi!'
    )
  })
})

describe('escapeHtml', () => {
  it('escapes the HTML-significant characters', () => {
    expect(escapeHtml(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&#39;')
  })
})

describe('code emails (password reset, verification) — wording and locale', () => {
  const sent = () => mockSend.mock.calls[0][0] as { subject: string; html: string }

  it('keeps the English password reset email outside a request', async () => {
    await sendPasswordResetEmail({ email: 'user@example.com', code: '123456', userName: 'Giorgi' })

    expect(sent().subject).toBe('Reset Your Password - ExtraTracker')
    expect(sent().html).toContain('lang="en"')
    expect(sent().html).toContain('Hi Giorgi,')
    expect(sent().html).toContain('This code will expire in <strong>15 minutes</strong>.')
    expect(sent().html).toContain('123456')
  })

  it('writes the password reset email in Georgian when the request locale is ka', async () => {
    mockGetLocale.mockResolvedValue('ka')

    await sendPasswordResetEmail({ email: 'user@example.com', code: '123456' })

    expect(sent().subject).toBe('პაროლის აღდგენა - ExtraTracker')
    expect(sent().html).toContain('lang="ka"')
    expect(sent().html).toContain('გამარჯობა!')
    expect(sent().html).toContain('კოდი <strong>15 წუთში</strong> იწურება.')
    expect(sent().html).not.toContain('Reset Your Password')
  })

  it('writes the email-change verification in Georgian when the request locale is ka', async () => {
    mockGetLocale.mockResolvedValue('ka')

    await sendVerificationEmail({
      email: 'new@example.com',
      code: '654321',
      purpose: 'email-change',
    })

    expect(sent().subject).toBe('ელფოსტის დადასტურება - ExtraTracker')
    expect(sent().html).toContain('ცვლილების დასადასტურებლად')
    expect(sent().html).not.toContain('Verify Your Email')
  })

  it('keeps the English sign-up verification by default and escapes the name', async () => {
    await sendVerificationEmail({ email: 'user@example.com', code: '654321', userName: '<b>G</b>' })

    expect(sent().subject).toBe('Verify Your Email - ExtraTracker')
    expect(sent().html).toContain('Welcome to ExtraTracker!')
    expect(sent().html).toContain('Hi &lt;b&gt;G&lt;/b&gt;,')
    expect(sent().html).not.toContain('<b>G</b>')
  })
})
