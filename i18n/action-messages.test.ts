import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import ka from '@/messages/ka.json'

const { mockGetLocale } = vi.hoisted(() => ({ mockGetLocale: vi.fn() }))
vi.mock('next-intl/server', () => ({ getLocale: mockGetLocale }))

import { fail, ok } from '@/lib/services/outcome'
import { validatePassword } from '@/lib/utils/password-validation'
import { validateCardNumber } from '@/lib/utils/card-validation'
import { MIN_PASSWORD_LENGTH } from '@/lib/constants/app-config'
import { actionFailure, actionMessage, toLocalizedActionResult } from './action-messages'
import { toIntlLocale } from './config'

beforeEach(() => {
  mockGetLocale.mockRejectedValue(new Error('No request scope'))
})

describe('actionMessage', () => {
  it('falls back to English outside a request', async () => {
    expect(await actionMessage('tooManyAttempts')).toBe(en.ActionMessages.tooManyAttempts)
  })

  it('uses the request locale', async () => {
    mockGetLocale.mockResolvedValue('ka')
    expect(await actionFailure('invalidCode')).toEqual({
      success: false,
      error: ka.ActionMessages.invalidCode,
    })
  })

  it('fills in values', async () => {
    mockGetLocale.mockResolvedValue('ka')
    expect(await actionMessage('passwordTooShort', { min: 8 })).toContain('8')
  })
})

describe('toLocalizedActionResult', () => {
  it('translates a service failure that carries a code', async () => {
    mockGetLocale.mockResolvedValue('ka')
    expect(await toLocalizedActionResult(fail('Payment card not found or access denied', 'cardNotFound'))).toEqual({
      success: false,
      error: ka.ActionMessages.cardNotFound,
    })
  })

  it('passes an uncoded failure through and keeps data on success', async () => {
    mockGetLocale.mockResolvedValue('ka')
    expect(await toLocalizedActionResult(fail('nope'))).toEqual({ success: false, error: 'nope' })
    expect(await toLocalizedActionResult(ok(42))).toEqual({ success: true, data: 42 })
  })
})

describe('validators expose translatable codes', () => {
  it('validatePassword returns the failing rule as a code', () => {
    expect(validatePassword('short')).toMatchObject({
      isValid: false,
      code: 'passwordTooShort',
      values: { min: MIN_PASSWORD_LENGTH },
    })
    expect(validatePassword('alllowercase1')).toMatchObject({ code: 'passwordUppercase' })
    expect(validatePassword('ALLUPPERCASE1')).toMatchObject({ code: 'passwordLowercase' })
    expect(validatePassword('NoDigitsHere')).toMatchObject({ code: 'passwordNumber' })
    expect(validatePassword('Str0ngPassword')).toEqual({ isValid: true })
  })

  it('validateCardNumber returns a code next to the English message', () => {
    expect(validateCardNumber('')).toMatchObject({ code: 'cardNumberRequired', error: 'Card number is required' })
    expect(validateCardNumber('1234')).toMatchObject({ code: 'cardNumberLength' })
    expect(validateCardNumber('4242424242424241')).toMatchObject({ code: 'cardNumberInvalid' })
    expect(validateCardNumber('4242424242424242')).toMatchObject({ isValid: true })
  })

  it('every code has a message in both languages', () => {
    for (const code of ['passwordTooShort', 'passwordUppercase', 'passwordLowercase', 'passwordNumber', 'cardNumberRequired', 'cardNumberLength', 'cardNumberInvalid'] as const) {
      expect(en.ActionMessages[code]).toBeTruthy()
      expect(ka.ActionMessages[code]).toBeTruthy()
    }
  })
})

describe('toIntlLocale', () => {
  it('maps app locales to Intl tags and falls back to English', () => {
    expect(toIntlLocale('ka')).toBe('ka-GE')
    expect(toIntlLocale('en')).toBe('en-US')
    expect(toIntlLocale('fr')).toBe('en-US')
    expect(toIntlLocale(undefined)).toBe('en-US')
  })
})
