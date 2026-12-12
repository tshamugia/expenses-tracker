import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockSendPush } = vi.hoisted(() => ({
  mockPrisma: {
    user: { findMany: vi.fn(), findUnique: vi.fn() },
    payment: { findMany: vi.fn() },
    debtScheduleItem: { findMany: vi.fn() },
    notification: { findFirst: vi.fn(), create: vi.fn() },
  },
  mockSendPush: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('./email', () => ({
  sendCategoryLimitEmail: vi.fn().mockResolvedValue({ success: true }),
  sendPaymentReminderEmail: vi.fn().mockResolvedValue({ success: true }),
  sendGoalMilestoneEmail: vi.fn().mockResolvedValue({ success: true }),
}))
vi.mock('./push-service', () => ({ sendPushToUser: mockSendPush }))

import {
  notifyCategoryLimitThreshold,
  notifyMonthCloseReminder,
  notifyPastOrOverdueExpense,
  paymentPushTag,
  sendUpcomingDebtNotifications,
  sendUpcomingPaymentNotifications,
  sendUserPaymentNotifications,
} from './notification-service'

const USER_ID = 'user-1'
const user = { id: USER_ID, email: 'user@example.com', name: 'Giorgi', notificationPreferences: null }
const payment = {
  id: 'pay-1',
  expenseId: 'exp-1',
  dueDate: new Date(2026, 0, 13), // due in 3 days on 2026-01-10
  amount: 120,
  paid: false,
  snoozedUntil: null,
  expense: { title: 'Internet', currency: 'GEL' },
}
const pushTag = () => mockSendPush.mock.calls[0][1].tag

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 0, 10, 9, 0, 0))
  vi.spyOn(console, 'log').mockImplementation(() => {})
  mockPrisma.user.findMany.mockResolvedValue([user])
  mockPrisma.user.findUnique.mockResolvedValue(user)
  mockPrisma.payment.findMany.mockResolvedValue([payment])
  mockPrisma.notification.findFirst.mockResolvedValue(null)
  mockPrisma.notification.create.mockResolvedValue({ id: 'ntf-1' })
  mockSendPush.mockResolvedValue({ success: true, sentCount: 1 })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('push tags', () => {
  it('tags payment reminders per payment (cron)', async () => {
    await sendUpcomingPaymentNotifications()
    expect(pushTag()).toBe('payment-pay-1')
    expect(paymentPushTag('pay-1')).toBe('payment-pay-1')
  })

  it('uses the same per-payment tag for the manual trigger and the instant overdue notice', async () => {
    await sendUserPaymentNotifications(USER_ID)
    await notifyPastOrOverdueExpense(USER_ID, 'Internet', new Date(2026, 0, 8), 120, 'GEL', 'pay-1', 'exp-1')

    expect(mockSendPush.mock.calls.map((call) => call[1].tag)).toEqual([
      'payment-pay-1',
      'payment-pay-1',
    ])
  })

  it('tags debt installment reminders per installment', async () => {
    mockPrisma.debtScheduleItem.findMany.mockResolvedValue([
      {
        id: 'item-7',
        payment: 100,
        dueDate: new Date(2026, 0, 12),
        debt: { id: 'debt-1', name: 'Loan', currency: 'GEL' },
      },
    ])

    await sendUpcomingDebtNotifications()

    expect(pushTag()).toBe('debt-installment-item-7')
  })

  it('tags category limit alerts per category, so 100% replaces 80%', async () => {
    await notifyCategoryLimitThreshold(
      USER_ID,
      { id: 'cat-1', name: 'Food' },
      { spent: 90, limit: 100, ratio: 0.9 },
      'GEL'
    )

    expect(pushTag()).toBe('category-limit-cat-1')
  })

  it('tags the month-close reminder per month', async () => {
    await notifyMonthCloseReminder(USER_ID, { month: '2026-01' })
    expect(pushTag()).toBe('month-close-2026-01')
  })
})
