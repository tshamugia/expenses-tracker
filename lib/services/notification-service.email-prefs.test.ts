import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockSendReminder, mockSendMilestone, mockSendPush, mockGetLocale } =
  vi.hoisted(() => ({
    mockPrisma: {
      user: { findMany: vi.fn(), findUnique: vi.fn() },
      payment: { findMany: vi.fn() },
      debtScheduleItem: { findMany: vi.fn() },
      notification: { findFirst: vi.fn(), create: vi.fn() },
    },
    mockSendReminder: vi.fn(),
    mockSendMilestone: vi.fn(),
    mockSendPush: vi.fn(),
    mockGetLocale: vi.fn(),
  }))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('./email', () => ({
  sendCategoryLimitEmail: vi.fn(),
  sendPaymentReminderEmail: mockSendReminder,
  sendGoalMilestoneEmail: mockSendMilestone,
}))
vi.mock('./push-service', () => ({ sendPushToUser: mockSendPush }))
vi.mock('next-intl/server', () => ({ getLocale: mockGetLocale }))

import {
  DEFAULT_NOTIFY_BEFORE_DAYS,
  isEmailEnabled,
  notifyGoalAchieved,
  notifyPastOrOverdueExpense,
  resolveNotifyBeforeDays,
  sendUpcomingDebtNotifications,
  sendUpcomingPaymentNotifications,
  sendUserPaymentNotifications,
} from './notification-service'

const USER_ID = 'user-1'

type Prefs = { emailEnabled?: boolean; notifyBeforeDays?: number } | null

const makeUser = (prefs: Prefs) => ({
  id: USER_ID,
  email: 'user@example.com',
  name: 'Giorgi',
  notificationPreferences: prefs,
})

const makePayment = (dueDate: Date, overrides = {}) => ({
  id: 'pay-1',
  expenseId: 'exp-1',
  dueDate,
  amount: 120,
  paid: false,
  snoozedUntil: null,
  expense: { title: 'Internet', currency: 'GEL' },
  ...overrides,
})

const createdData = () =>
  mockPrisma.notification.create.mock.calls.map(
    (call) => (call[0] as { data: { title: string; message: string; type: string } }).data
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 0, 10, 9, 0, 0)) // 2026-01-10
  vi.spyOn(console, 'log').mockImplementation(() => {})

  // Cron: no request scope, so next-intl has no locale to give
  mockGetLocale.mockRejectedValue(new Error('No request scope'))
  mockPrisma.notification.findFirst.mockResolvedValue(null)
  mockPrisma.notification.create.mockResolvedValue({ id: 'ntf-1' })
  mockPrisma.debtScheduleItem.findMany.mockResolvedValue([])
  mockSendReminder.mockResolvedValue({ success: true })
  mockSendMilestone.mockResolvedValue({ success: true })
  mockSendPush.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('resolveNotifyBeforeDays', () => {
  it('uses a valid stored value, including 0 (remind on the due day)', () => {
    expect(resolveNotifyBeforeDays(5)).toBe(5)
    expect(resolveNotifyBeforeDays(0)).toBe(0)
    expect(resolveNotifyBeforeDays(30)).toBe(30)
  })

  it('falls back to the default without a preference or for an invalid value', () => {
    expect(DEFAULT_NOTIFY_BEFORE_DAYS).toBe(3)
    expect(resolveNotifyBeforeDays(undefined)).toBe(3)
    expect(resolveNotifyBeforeDays(null)).toBe(3)
    expect(resolveNotifyBeforeDays(-1)).toBe(3)
    expect(resolveNotifyBeforeDays(31)).toBe(3)
    expect(resolveNotifyBeforeDays(2.5)).toBe(3)
  })
})

describe('isEmailEnabled', () => {
  it('is on by default and off only when explicitly disabled', () => {
    expect(isEmailEnabled(null)).toBe(true)
    expect(isEmailEnabled(undefined)).toBe(true)
    expect(isEmailEnabled({})).toBe(true)
    expect(isEmailEnabled({ emailEnabled: true })).toBe(true)
    expect(isEmailEnabled({ emailEnabled: false })).toBe(false)
  })
})

describe('sendUpcomingPaymentNotifications — preferences', () => {
  it('creates the in-app notification and push but no email when email is off', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser({ emailEnabled: false })])
    mockPrisma.payment.findMany.mockResolvedValue([makePayment(new Date(2026, 0, 5))])

    const result = await sendUpcomingPaymentNotifications()

    expect(result).toEqual({ success: true, sentCount: 0, errors: [] })
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1)
    expect(mockSendPush).toHaveBeenCalledTimes(1)
    expect(mockSendReminder).not.toHaveBeenCalled()
  })

  it('emails users without a preference row (email defaults to on)', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser(null)])
    mockPrisma.payment.findMany.mockResolvedValue([makePayment(new Date(2026, 0, 13))])

    const result = await sendUpcomingPaymentNotifications()

    expect(result.sentCount).toBe(1)
    expect(mockSendReminder).toHaveBeenCalledTimes(1)
  })

  it('queries the day that is notifyBeforeDays away instead of a fixed 3 days', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser({ notifyBeforeDays: 5 })])
    mockPrisma.payment.findMany.mockResolvedValue([])

    await sendUpcomingPaymentNotifications()

    const where = mockPrisma.payment.findMany.mock.calls[0][0].where
    const window = where.OR[0].dueDate
    expect(window.gte).toEqual(new Date(2026, 0, 15, 0, 0, 0, 0))
    expect(window.lte).toEqual(new Date(2026, 0, 15, 23, 59, 59, 999))
    expect(where.OR[1]).toEqual({ dueDate: { lt: new Date(2026, 0, 10) } })
  })

  it('reminds for a payment due in notifyBeforeDays days with that day count', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser({ notifyBeforeDays: 5 })])
    mockPrisma.payment.findMany.mockResolvedValue([makePayment(new Date(2026, 0, 15))])

    const result = await sendUpcomingPaymentNotifications()

    expect(result.sentCount).toBe(1)
    expect(createdData()[0]).toMatchObject({
      type: 'payment',
      title: 'Payment Reminder',
      message: 'Internet is due in 5 days',
    })
    expect(mockSendReminder).toHaveBeenCalledWith(
      expect.objectContaining({ daysUntilDue: 5 })
    )
  })

  it('no longer reminds on day 3 when the user chose another lead time', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser({ notifyBeforeDays: 5 })])
    // Returned anyway (as if the query matched) — the day check must still skip it
    mockPrisma.payment.findMany.mockResolvedValue([makePayment(new Date(2026, 0, 13))])

    const result = await sendUpcomingPaymentNotifications()

    expect(result.sentCount).toBe(0)
    expect(mockPrisma.notification.create).not.toHaveBeenCalled()
  })

  it('reminds on the due day itself when notifyBeforeDays is 0', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser({ notifyBeforeDays: 0 })])
    mockPrisma.payment.findMany.mockResolvedValue([makePayment(new Date(2026, 0, 10))])

    await sendUpcomingPaymentNotifications()

    expect(createdData()[0]).toMatchObject({ message: 'Internet is due today' })
  })

  it('uses singular/plural day wording for overdue payments', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser(null)])
    mockPrisma.payment.findMany.mockResolvedValue([
      makePayment(new Date(2026, 0, 9)),
      makePayment(new Date(2026, 0, 5), { id: 'pay-2', expense: { title: 'Gym', currency: 'GEL' } }),
    ])

    await sendUpcomingPaymentNotifications()

    expect(createdData().map((d) => d.message)).toEqual([
      'Internet is 1 day overdue',
      'Gym is 5 days overdue',
    ])
  })
})

describe('payment reminder texts follow the locale', () => {
  it('writes the in-app text in Georgian when the request locale is ka', async () => {
    mockGetLocale.mockResolvedValue('ka')
    mockPrisma.user.findUnique.mockResolvedValue(makeUser(null))
    mockPrisma.payment.findMany.mockResolvedValue([makePayment(new Date(2026, 0, 13))])

    await sendUserPaymentNotifications(USER_ID)

    expect(createdData()[0]).toMatchObject({
      title: 'გადახდის შეხსენება',
      message: 'Internet — გადახდის ვადა 3 დღეში იწურება',
    })
  })

  it('falls back to English without a request locale (cron)', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser(null)])
    mockPrisma.payment.findMany.mockResolvedValue([makePayment(new Date(2026, 0, 13))])

    await sendUpcomingPaymentNotifications()

    expect(createdData()[0]).toMatchObject({ message: 'Internet is due in 3 days' })
  })
})

describe('sendUserPaymentNotifications — preferences', () => {
  it('skips the email when email is off and honours notifyBeforeDays', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      makeUser({ emailEnabled: false, notifyBeforeDays: 7 })
    )
    mockPrisma.payment.findMany.mockResolvedValue([makePayment(new Date(2026, 0, 17))])

    const result = await sendUserPaymentNotifications(USER_ID)

    expect(result.sentCount).toBe(0)
    expect(createdData()[0]).toMatchObject({ message: 'Internet is due in 7 days' })
    expect(mockSendReminder).not.toHaveBeenCalled()
  })
})

describe('notifyPastOrOverdueExpense — preferences', () => {
  it('creates the in-app notification but sends no email when email is off', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ emailEnabled: false }))

    const result = await notifyPastOrOverdueExpense(
      USER_ID,
      'Rent',
      new Date(2026, 0, 8),
      900,
      'GEL',
      'pay-1',
      'exp-1'
    )

    expect(result.success).toBe(true)
    expect(createdData()[0]).toMatchObject({
      title: 'New Overdue Payment Added',
      message: 'Rent was due 2 days ago',
    })
    expect(mockSendReminder).not.toHaveBeenCalled()
  })

  it('still emails when email is on', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ emailEnabled: true }))

    await notifyPastOrOverdueExpense(USER_ID, 'Rent', new Date(2026, 0, 10), 900, 'GEL', 'pay-1', 'exp-1')

    expect(createdData()[0]).toMatchObject({ message: 'Rent is due today' })
    expect(mockSendReminder).toHaveBeenCalledTimes(1)
  })
})

describe('sendUpcomingDebtNotifications — preferences', () => {
  it('creates the debt reminder in-app but sends no email when email is off', async () => {
    mockPrisma.user.findMany.mockResolvedValue([makeUser({ emailEnabled: false })])
    mockPrisma.debtScheduleItem.findMany.mockResolvedValue([
      {
        id: 'item-1',
        payment: 249.62,
        dueDate: new Date(2026, 0, 12),
        debt: { id: 'debt-1', name: 'Consumer loan', currency: 'GEL' },
      },
    ])

    const result = await sendUpcomingDebtNotifications()

    expect(result.sentCount).toBe(0)
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1)
    expect(mockSendReminder).not.toHaveBeenCalled()
  })
})

describe('milestone emails — preferences', () => {
  it('does not email a goal milestone when email is off', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ emailEnabled: false }))

    const result = await notifyGoalAchieved(USER_ID, 'New laptop')

    expect(result.success).toBe(true)
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1)
    expect(mockSendMilestone).not.toHaveBeenCalled()
  })
})
