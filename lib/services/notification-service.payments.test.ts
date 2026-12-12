import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma, mockSendReminder, mockSendPush } = vi.hoisted(() => ({
  mockPrisma: {
    user: { findMany: vi.fn(), findUnique: vi.fn() },
    payment: { findMany: vi.fn() },
    notification: { findFirst: vi.fn(), create: vi.fn() },
  },
  mockSendReminder: vi.fn(),
  mockSendPush: vi.fn(),
}))

vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))
vi.mock('./email', () => ({
  sendCategoryLimitEmail: vi.fn(),
  sendPaymentReminderEmail: mockSendReminder,
}))
vi.mock('./push-service', () => ({ sendPushToUser: mockSendPush }))

import {
  sendUpcomingPaymentNotifications,
  sendUserPaymentNotifications,
} from './notification-service'

const USER_ID = 'user-1'

type StoredNotification = { userId: string; metadata?: string | null }
type MetadataFilter = { metadata?: { contains?: string } }
type NotificationWhere = MetadataFilter & {
  userId?: string
  AND?: MetadataFilter[]
}

// In-memory stand-in for the Notification table: create() stores rows and
// findFirst() applies the userId + metadata "contains" filters the service
// uses, so consecutive cron runs see the notifications earlier runs created.
let notifications: StoredNotification[] = []

const makePayment = (overrides = {}) => ({
  id: 'pay-1',
  expenseId: 'exp-1',
  dueDate: new Date(2026, 0, 5), // 5 days overdue on 2026-01-10
  amount: 120,
  paid: false,
  snoozedUntil: null,
  expense: { title: 'Internet', currency: 'GEL' },
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 0, 10, 9, 0, 0)) // 2026-01-10
  vi.spyOn(console, 'log').mockImplementation(() => {})

  notifications = []
  mockPrisma.notification.create.mockImplementation(
    async ({ data }: { data: StoredNotification }) => {
      notifications.push(data)
      return { id: `ntf-${notifications.length}` }
    }
  )
  mockPrisma.notification.findFirst.mockImplementation(
    async ({ where }: { where: NotificationWhere }) => {
      const needles = [
        where.metadata?.contains,
        ...(where.AND ?? []).map((clause) => clause.metadata?.contains),
      ].filter((needle): needle is string => typeof needle === 'string')
      const hit = notifications.find(
        (n) =>
          (where.userId === undefined || n.userId === where.userId) &&
          needles.every((needle) => (n.metadata ?? '').includes(needle))
      )
      return hit ? { id: 'existing' } : null
    }
  )

  mockPrisma.user.findMany.mockResolvedValue([
    {
      id: USER_ID,
      email: 'user@example.com',
      name: 'Giorgi',
      notificationPreferences: { emailEnabled: true },
    },
  ])
  mockPrisma.user.findUnique.mockResolvedValue({
    email: 'user@example.com',
    name: 'Giorgi',
  })
  mockPrisma.payment.findMany.mockResolvedValue([makePayment()])
  mockSendReminder.mockResolvedValue({ success: true })
  mockSendPush.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('sendUpcomingPaymentNotifications — overdue dedup', () => {
  it('sends an overdue payment reminder (in-app + push + email) the first time', async () => {
    const result = await sendUpcomingPaymentNotifications()

    expect(result).toEqual({ success: true, sentCount: 1, errors: [] })
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1)
    expect(mockPrisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER_ID,
        type: 'error',
        title: 'Overdue Payment',
        metadata: expect.stringContaining('"paymentId":"pay-1"'),
      }),
    })
    expect(mockSendPush).toHaveBeenCalledTimes(1)
    expect(mockSendReminder).toHaveBeenCalledTimes(1)
    expect(mockSendReminder).toHaveBeenCalledWith(
      expect.objectContaining({ expenseTitle: 'Internet', daysUntilDue: -5 })
    )
  })

  it('looks up an existing overdue notification for the same payment and user', async () => {
    await sendUpcomingPaymentNotifications()

    expect(mockPrisma.notification.findFirst).toHaveBeenCalledWith({
      where: {
        userId: USER_ID,
        AND: [
          { metadata: { contains: '"paymentId":"pay-1"' } },
          { metadata: { contains: '"isOverdue":true' } },
        ],
      },
      select: { id: true },
    })
  })

  it('notifies an overdue payment only once across repeated cron runs', async () => {
    await sendUpcomingPaymentNotifications()
    vi.setSystemTime(new Date(2026, 0, 11, 9, 0, 0)) // next day's run
    const second = await sendUpcomingPaymentNotifications()
    const third = await sendUpcomingPaymentNotifications() // same-day re-run

    expect(second.sentCount).toBe(0)
    expect(third.sentCount).toBe(0)
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1)
    expect(mockSendPush).toHaveBeenCalledTimes(1)
    expect(mockSendReminder).toHaveBeenCalledTimes(1)
  })

  it('counts an overdue notification written before this fix (instant or old cron) as already sent', async () => {
    // Shape written by notifyPastOrOverdueExpense / the old cron
    notifications.push({
      userId: USER_ID,
      metadata: JSON.stringify({
        paymentId: 'pay-1',
        expenseId: 'exp-1',
        dueDate: new Date(2026, 0, 5),
        amount: 120,
        isOverdue: true,
        daysUntilDue: -2,
        isNewExpense: true,
      }),
    })

    const result = await sendUpcomingPaymentNotifications()

    expect(result.sentCount).toBe(0)
    expect(mockPrisma.notification.create).not.toHaveBeenCalled()
    expect(mockSendReminder).not.toHaveBeenCalled()
  })

  it('a non-overdue reminder for the same payment does not block the overdue one', async () => {
    notifications.push({
      userId: USER_ID,
      metadata: JSON.stringify({
        paymentId: 'pay-1',
        expenseId: 'exp-1',
        isOverdue: false,
        daysUntilDue: 3,
      }),
    })

    const result = await sendUpcomingPaymentNotifications()

    expect(result.sentCount).toBe(1)
    expect(mockPrisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'error' }),
    })
  })

  it('dedups per payment: only the not-yet-notified overdue payment is sent', async () => {
    notifications.push({
      userId: USER_ID,
      metadata: JSON.stringify({ paymentId: 'pay-1', isOverdue: true }),
    })
    mockPrisma.payment.findMany.mockResolvedValue([
      makePayment(),
      makePayment({
        id: 'pay-2',
        expenseId: 'exp-2',
        dueDate: new Date(2026, 0, 7),
        expense: { title: 'Gym', currency: 'GEL' },
      }),
    ])

    const result = await sendUpcomingPaymentNotifications()

    expect(result.sentCount).toBe(1)
    expect(mockSendReminder).toHaveBeenCalledTimes(1)
    expect(mockSendReminder).toHaveBeenCalledWith(
      expect.objectContaining({ expenseTitle: 'Gym' })
    )
  })

  it('leaves the 3-day upcoming reminder unchanged (not deduped)', async () => {
    mockPrisma.payment.findMany.mockResolvedValue([
      makePayment({ dueDate: new Date(2026, 0, 13) }), // due in 3 days
    ])
    mockPrisma.notification.findFirst.mockResolvedValue({ id: 'existing' })

    const result = await sendUpcomingPaymentNotifications()

    expect(result.sentCount).toBe(1)
    expect(mockPrisma.notification.findFirst).not.toHaveBeenCalled()
    expect(mockPrisma.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'payment',
        title: 'Payment Reminder',
      }),
    })
  })

  it('still skips snoozed payments without touching the dedup lookup', async () => {
    mockPrisma.payment.findMany.mockResolvedValue([
      makePayment({ snoozedUntil: new Date(2026, 0, 20) }),
    ])

    const result = await sendUpcomingPaymentNotifications()

    expect(result.sentCount).toBe(0)
    expect(mockPrisma.notification.findFirst).not.toHaveBeenCalled()
    expect(mockSendReminder).not.toHaveBeenCalled()
  })
})

describe('sendUserPaymentNotifications — overdue dedup', () => {
  it('sends an overdue reminder once, then skips it on the next trigger', async () => {
    const first = await sendUserPaymentNotifications(USER_ID)
    const second = await sendUserPaymentNotifications(USER_ID)

    expect(first.sentCount).toBe(1)
    expect(second.sentCount).toBe(0)
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1)
    expect(mockSendPush).toHaveBeenCalledTimes(1)
    expect(mockSendReminder).toHaveBeenCalledTimes(1)
  })

  it('skips an overdue payment the cron already notified', async () => {
    await sendUpcomingPaymentNotifications()
    vi.clearAllMocks()

    const result = await sendUserPaymentNotifications(USER_ID)

    expect(result).toEqual({ success: true, sentCount: 0, errors: [] })
    expect(mockPrisma.notification.create).not.toHaveBeenCalled()
    expect(mockSendReminder).not.toHaveBeenCalled()
  })
})
