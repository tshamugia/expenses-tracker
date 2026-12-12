/**
 * Notification Service
 * Handles checking for upcoming payments and sending email reminders
 *
 * Server-only module, called from other services, Server Actions and the cron
 * route. It is intentionally not a 'use server' file: that directive would
 * expose every export as a public Server Action.
 */

import prisma from '@/lib/db/prisma'
import { getServerTranslator } from '@/i18n/server-translator'
import {
  sendCategoryLimitEmail,
  sendGoalMilestoneEmail,
  sendPaymentReminderEmail,
} from './email'
import { sendPushToUser } from './push-service'

export interface NotificationResult {
  success: boolean
  sentCount: number
  errors: string[]
}

/** Reminder lead time when the user has no (valid) notifyBeforeDays setting. */
export const DEFAULT_NOTIFY_BEFORE_DAYS = 3
const MAX_NOTIFY_BEFORE_DAYS = 30

/**
 * The user's reminder lead time in days (NotificationPreference.notifyBeforeDays),
 * falling back to the default when there is no preference row or the stored
 * value is not a whole number in 0..30.
 */
export function resolveNotifyBeforeDays(value: number | null | undefined): number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_NOTIFY_BEFORE_DAYS
    ? value
    : DEFAULT_NOTIFY_BEFORE_DAYS
}

/**
 * Whether the user wants notification emails. Email is on by default (the
 * column defaults to true and a user may have no preference row yet), so only
 * an explicit emailEnabled = false turns it off. In-app notifications and push
 * (gated by pushEnabled in push-service) are not affected.
 */
export function isEmailEnabled(
  prefs: { emailEnabled?: boolean | null } | null | undefined
): boolean {
  return prefs?.emailEnabled !== false
}

/** Email + name of the user, or null when they turned notification emails off. */
async function getEmailRecipient(
  userId: string
): Promise<{ email: string; name: string | null } | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      name: true,
      notificationPreferences: { select: { emailEnabled: true } },
    },
  })
  if (!user || !isEmailEnabled(user.notificationPreferences)) return null
  return { email: user.email, name: user.name }
}

type PaymentTranslator = Awaited<ReturnType<typeof getServerTranslator>>

/**
 * Title, text and type of a scheduled payment reminder: overdue, or due in
 * exactly notifyBeforeDays days. Null for any other day.
 */
function describePaymentReminder(
  t: PaymentTranslator,
  title: string,
  daysUntilDue: number,
  notifyBeforeDays: number
): { type: 'payment' | 'error'; title: string; message: string } | null {
  if (daysUntilDue < 0) {
    return {
      type: 'error',
      title: t('overdueTitle'),
      message: t('overdueMessage', { title, days: Math.abs(daysUntilDue) }),
    }
  }
  if (daysUntilDue === notifyBeforeDays) {
    return {
      type: 'payment',
      title: t('reminderTitle'),
      message:
        daysUntilDue === 0
          ? t('dueTodayMessage', { title })
          : t('upcomingMessage', { title, days: daysUntilDue }),
    }
  }
  return null
}

/** Start and end of the day that is `days` days after `today` (local time). */
function dayBounds(today: Date, days: number): { start: Date; end: Date } {
  const start = new Date(today)
  start.setDate(today.getDate() + days)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setHours(23, 59, 59, 999)
  return { start, end }
}

/**
 * Push tag for a payment's reminders: a later reminder for the same payment
 * (e.g. "due in 3 days", then "overdue") replaces the earlier one on the
 * device instead of stacking up.
 */
export function paymentPushTag(paymentId: string): string {
  return `payment-${paymentId}`
}

/**
 * Dedup for overdue payment reminders (same approach as the debt reminders'
 * metadata marker): true when the user already has an overdue notification
 * for this payment, so the daily cron sends it at most once instead of on
 * every run. Matches the metadata that every payment notification already
 * writes ("paymentId" + "isOverdue":true), so notifications created before
 * this check existed — including the instant one from
 * notifyPastOrOverdueExpense — also count, and no schema change is needed.
 */
async function hasOverduePaymentNotification(
  userId: string,
  paymentId: string
): Promise<boolean> {
  const existing = await prisma.notification.findFirst({
    where: {
      userId,
      AND: [
        { metadata: { contains: `"paymentId":"${paymentId}"` } },
        { metadata: { contains: '"isOverdue":true' } },
      ],
    },
    select: { id: true },
  })
  return existing !== null
}

/**
 * Check for upcoming payments and send email notifications
 * This should be called by a cron job or scheduled task
 *
 * Notification triggers (ONLY these two):
 * - Payments due in exactly notifyBeforeDays days (default 3; upcoming reminder)
 * - Overdue payments (past due date and not paid)
 *
 * Always creates the in-app notification; the email goes out only when the
 * user has email notifications enabled. Texts use the request locale, or the
 * default locale (English) when run from the cron, since no per-user language
 * is stored.
 */
export async function sendUpcomingPaymentNotifications(): Promise<NotificationResult> {
  const errors: string[] = []
  let sentCount = 0

  try {
    // In-app notifications go to every user; emailEnabled gates only the email
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        notificationPreferences: {
          select: {
            emailEnabled: true,
            notifyBeforeDays: true,
          },
        },
      },
    })

    console.log(`Found ${users.length} users to check for notifications`)

    const now = new Date()
    now.setHours(0, 0, 0, 0) // Start of today

    const t = await getServerTranslator('PaymentNotifications')

    // Process each user
    for (const user of users) {
      try {
        const notifyBeforeDays = resolveNotifyBeforeDays(
          user.notificationPreferences?.notifyBeforeDays
        )
        const reminderDay = dayBounds(now, notifyBeforeDays)
        const wantsEmail = isEmailEnabled(user.notificationPreferences)

        // Find payments that match our criteria:
        // 1. Due in exactly notifyBeforeDays days
        // 2. Overdue (before today)
        const paymentsToNotify = await prisma.payment.findMany({
          where: {
            expense: {
              userId: user.id,
            },
            paid: false,
            skippedAt: null,
            OR: [
              // Payments due in exactly notifyBeforeDays days
              {
                dueDate: {
                  gte: reminderDay.start,
                  lte: reminderDay.end,
                },
              },
              // Overdue payments (before today)
              {
                dueDate: {
                  lt: now,
                },
              },
            ],
          },
          include: {
            expense: {
              select: {
                title: true,
                currency: true,
              },
            },
          },
          orderBy: {
            dueDate: 'asc',
          },
        })

        if (paymentsToNotify.length === 0) {
          console.log(`User ${user.email}: No notifications needed`)
          continue
        }

        console.log(`User ${user.email}: Found ${paymentsToNotify.length} payments to notify`)

        // Process each payment
        for (const payment of paymentsToNotify) {
          const daysUntilDue = Math.ceil(
            (payment.dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
          )

          // Skip if snoozed
          if (payment.snoozedUntil && payment.snoozedUntil > now) {
            console.log(`  Skipping snoozed payment: ${payment.expense.title}`)
            continue
          }

          // Determine notification type and message based on days until due
          const reminder = describePaymentReminder(
            t,
            payment.expense.title,
            daysUntilDue,
            notifyBeforeDays
          )
          if (!reminder) {
            // This shouldn't happen based on our query, but just in case
            console.log(`  Skipping unexpected payment: ${payment.expense.title} (${daysUntilDue} days)`)
            continue
          }
          // Dedup: at most one overdue notification per payment
          if (
            daysUntilDue < 0 &&
            (await hasOverduePaymentNotification(user.id, payment.id))
          ) {
            console.log(`  Skipping already-notified overdue payment: ${payment.expense.title}`)
            continue
          }
          const {
            type: notificationType,
            title: notificationTitle,
            message: messageText,
          } = reminder
          console.log(`  Sending ${notificationType} reminder for: ${payment.expense.title} (${daysUntilDue} days)`)

          // ALWAYS create in-app notification (regardless of email preference)
          await prisma.notification.create({
            data: {
              userId: user.id,
              title: notificationTitle,
              message: messageText,
              type: notificationType,
              actionUrl: '/expenses',
              metadata: JSON.stringify({
                paymentId: payment.id,
                expenseId: payment.expenseId,
                dueDate: payment.dueDate,
                amount: Number(payment.amount),
                isOverdue: daysUntilDue < 0,
                daysUntilDue,
              }),
            },
          })

          console.log(`  ✓ In-app notification created`)

          // Best-effort web push (no-op if push disabled / no subscriptions)
          await sendPushToUser(user.id, {
            title: notificationTitle,
            body: messageText,
            url: '/expenses',
            tag: paymentPushTag(payment.id),
          })

          if (!wantsEmail) {
            console.log(`  Email skipped (email notifications are off)`)
            continue
          }

          const emailResult = await sendPaymentReminderEmail({
            email: user.email,
            userName: user.name || undefined,
            expenseTitle: payment.expense.title,
            amount: Number(payment.amount),
            currency: payment.expense.currency,
            dueDate: payment.dueDate,
            daysUntilDue,
          })

          if (emailResult.success) {
            sentCount++
            console.log(`  ✓ Email sent successfully`)
          } else {
            const errorMsg = `Failed to send email to ${user.email} for ${payment.expense.title}: ${emailResult.error}`
            errors.push(errorMsg)
            console.error(`  ✗ ${errorMsg}`)
          }
        }
      } catch (error) {
        const errorMsg = `Error processing notifications for user ${user.email}: ${error instanceof Error ? error.message : 'Unknown error'}`
        errors.push(errorMsg)
        console.error(errorMsg)
      }
    }

    return {
      success: true,
      sentCount,
      errors,
    }
  } catch (error) {
    console.error('Error in sendUpcomingPaymentNotifications:', error)
    return {
      success: false,
      sentCount,
      errors: [
        ...errors,
        error instanceof Error ? error.message : 'Unknown error occurred',
      ],
    }
  }
}

/**
 * Create instant notification when a new expense is added with past or overdue due date
 * This should be called immediately after creating an expense with a past due date
 *
 * Always creates the in-app notification; emails only when the user has
 * email notifications enabled.
 */
export async function notifyPastOrOverdueExpense(
  userId: string,
  expenseTitle: string,
  dueDate: Date,
  amount: number,
  currency: string,
  paymentId: string,
  expenseId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    // Get user information
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        name: true,
        notificationPreferences: { select: { emailEnabled: true } },
      },
    })

    if (!user) {
      return { success: false, error: 'User not found' }
    }

    const now = new Date()
    now.setHours(0, 0, 0, 0)
    const dueDateNormalized = new Date(dueDate)
    dueDateNormalized.setHours(0, 0, 0, 0)

    const daysUntilDue = Math.ceil(
      (dueDateNormalized.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
    )

    // Only notify if the due date is in the past or today
    if (daysUntilDue > 0) {
      return { success: true } // Not overdue, no notification needed
    }

    const t = await getServerTranslator('PaymentNotifications')
    let notificationType: 'warning' | 'error' = 'warning'
    let notificationTitle = t('newDueTodayTitle')
    let messageText = ''

    if (daysUntilDue < 0) {
      // Overdue
      const daysOverdue = Math.abs(daysUntilDue)
      notificationType = 'error'
      notificationTitle = t('newOverdueTitle')
      messageText = t('newOverdueMessage', { title: expenseTitle, days: daysOverdue })
      console.log(`Creating instant notification: ${expenseTitle} is ${daysOverdue} days overdue`)
    } else {
      // Due today
      messageText = t('dueTodayMessage', { title: expenseTitle })
      console.log(`Creating instant notification: ${expenseTitle} is due today`)
    }

    // ALWAYS create in-app notification
    await prisma.notification.create({
      data: {
        userId,
        title: notificationTitle,
        message: messageText,
        type: notificationType,
        actionUrl: '/expenses',
        metadata: JSON.stringify({
          paymentId,
          expenseId,
          dueDate,
          amount,
          isOverdue: daysUntilDue < 0,
          daysUntilDue,
          isNewExpense: true,
        }),
      },
    })

    console.log(`  ✓ In-app notification created`)

    // Best-effort web push (no-op if push disabled / no subscriptions)
    await sendPushToUser(userId, {
      title: notificationTitle,
      body: messageText,
      url: '/expenses',
      tag: paymentPushTag(paymentId),
    })

    if (!isEmailEnabled(user.notificationPreferences)) {
      return { success: true }
    }

    const emailResult = await sendPaymentReminderEmail({
      email: user.email,
      userName: user.name || undefined,
      expenseTitle,
      amount,
      currency,
      dueDate,
      daysUntilDue,
    })

    if (emailResult.success) {
      console.log(`  ✓ Email sent successfully`)
    } else {
      console.error(`  ✗ Failed to send email for new overdue expense: ${emailResult.error}`)
      // Don't return error, notification was still created
    }

    return { success: true }
  } catch (error) {
    console.error('Error in notifyPastOrOverdueExpense:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Manual trigger for testing - checks and sends notifications for a specific user
 * Same rules as main notification service:
 * - Only notifyBeforeDays-day and overdue notifications
 * - Always creates in-app notifications; emails only when enabled
 */
export async function sendUserPaymentNotifications(
  userId: string
): Promise<NotificationResult> {
  const errors: string[] = []
  let sentCount = 0

  try {
    // Get user information
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        name: true,
        notificationPreferences: {
          select: { emailEnabled: true, notifyBeforeDays: true },
        },
      },
    })

    if (!user) {
      return {
        success: false,
        sentCount: 0,
        errors: ['User not found'],
      }
    }

    const now = new Date()
    now.setHours(0, 0, 0, 0)

    const notifyBeforeDays = resolveNotifyBeforeDays(
      user.notificationPreferences?.notifyBeforeDays
    )
    const reminderDay = dayBounds(now, notifyBeforeDays)
    const wantsEmail = isEmailEnabled(user.notificationPreferences)
    const t = await getServerTranslator('PaymentNotifications')

    // Find payments: notifyBeforeDays days out OR overdue
    const paymentsToNotify = await prisma.payment.findMany({
      where: {
        expense: {
          userId,
        },
        paid: false,
        skippedAt: null,
        OR: [
          // Payments due in exactly notifyBeforeDays days
          {
            dueDate: {
              gte: reminderDay.start,
              lte: reminderDay.end,
            },
          },
          // Overdue payments
          {
            dueDate: {
              lt: now,
            },
          },
        ],
      },
      include: {
        expense: {
          select: {
            title: true,
            currency: true,
          },
        },
      },
      orderBy: {
        dueDate: 'asc',
      },
    })

    // Process each payment
    for (const payment of paymentsToNotify) {
      const daysUntilDue = Math.ceil(
        (payment.dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
      )

      // Skip if snoozed
      if (payment.snoozedUntil && payment.snoozedUntil > now) {
        continue
      }

      const reminder = describePaymentReminder(
        t,
        payment.expense.title,
        daysUntilDue,
        notifyBeforeDays
      )
      if (!reminder) continue // Skip other days
      // Dedup: at most one overdue notification per payment
      if (
        daysUntilDue < 0 &&
        (await hasOverduePaymentNotification(userId, payment.id))
      ) {
        continue
      }
      const {
        type: notificationType,
        title: notificationTitle,
        message: messageText,
      } = reminder

      // ALWAYS create in-app notification
      await prisma.notification.create({
        data: {
          userId,
          title: notificationTitle,
          message: messageText,
          type: notificationType,
          actionUrl: '/expenses',
          metadata: JSON.stringify({
            paymentId: payment.id,
            expenseId: payment.expenseId,
            dueDate: payment.dueDate,
            amount: Number(payment.amount),
            isOverdue: daysUntilDue < 0,
            daysUntilDue,
          }),
        },
      })

      // Best-effort web push (no-op if push disabled / no subscriptions)
      await sendPushToUser(userId, {
        title: notificationTitle,
        body: messageText,
        url: '/expenses',
        tag: paymentPushTag(payment.id),
      })

      if (!wantsEmail) continue

      const emailResult = await sendPaymentReminderEmail({
        email: user.email,
        userName: user.name || undefined,
        expenseTitle: payment.expense.title,
        amount: Number(payment.amount),
        currency: payment.expense.currency,
        dueDate: payment.dueDate,
        daysUntilDue,
      })

      if (emailResult.success) {
        sentCount++
      } else {
        errors.push(`Failed to send email: ${emailResult.error}`)
      }
    }

    return {
      success: true,
      sentCount,
      errors,
    }
  } catch (error) {
    console.error('Error in sendUserPaymentNotifications:', error)
    return {
      success: false,
      sentCount,
      errors: [
        ...errors,
        error instanceof Error ? error.message : 'Unknown error occurred',
      ],
    }
  }
}

/**
 * Debt milestone (Phase 2): the final installment closed the debt.
 * In-app + best-effort push. Called from recordDebtPayment.
 */
export async function notifyDebtPaidOff(
  userId: string,
  debtName: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const t = await getServerTranslator('DebtNotifications')
    const title = t('paidOffTitle')
    const message = t('paidOffMessage', { debt: debtName })

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: 'success',
        actionUrl: '/debts',
        metadata: JSON.stringify({ kind: 'debt-paid-off', debtName }),
      },
    })

    await sendPushToUser(userId, { title, body: message, url: '/debts' })

    return { success: true }
  } catch (error) {
    console.error('Error in notifyDebtPaidOff:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Debt installment reminders (Phase 2), for the daily cron.
 * Triggers, deduped once per installment per event via a metadata marker:
 * - upcoming: due within the user's notifyBeforeDays window (incl. today)
 * - overdue: past due and unpaid
 * Sends in-app + email + best-effort push. Archived / paid-off debts skipped.
 */
export async function sendUpcomingDebtNotifications(): Promise<NotificationResult> {
  const errors: string[] = []
  let sentCount = 0

  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        notificationPreferences: {
          select: { notifyBeforeDays: true, emailEnabled: true },
        },
      },
    })

    const now = new Date()
    now.setHours(0, 0, 0, 0)

    const t = await getServerTranslator('DebtNotifications')

    for (const user of users) {
      try {
        const notifyBeforeDays = resolveNotifyBeforeDays(
          user.notificationPreferences?.notifyBeforeDays
        )
        const wantsEmail = isEmailEnabled(user.notificationPreferences)
        const windowEnd = new Date(now)
        windowEnd.setDate(now.getDate() + notifyBeforeDays)
        windowEnd.setHours(23, 59, 59, 999)

        const items = await prisma.debtScheduleItem.findMany({
          where: {
            paid: false,
            debt: { userId: user.id, status: 'ACTIVE' },
            dueDate: { lte: windowEnd },
          },
          include: {
            debt: { select: { id: true, name: true, currency: true } },
          },
          orderBy: { dueDate: 'asc' },
        })

        for (const item of items) {
          const due = new Date(item.dueDate)
          due.setHours(0, 0, 0, 0)
          const daysUntilDue = Math.ceil(
            (due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
          )
          const kind = daysUntilDue < 0 ? 'overdue' : 'upcoming'
          const debtKey = `debt:${item.id}:${kind}`

          // Dedup: at most one notification per installment per event
          const existing = await prisma.notification.findFirst({
            where: {
              userId: user.id,
              metadata: { contains: `"debtKey":"${debtKey}"` },
            },
            select: { id: true },
          })
          if (existing) continue

          const amount = Number(item.payment)
          const title =
            kind === 'overdue' ? t('overdueTitle') : t('upcomingTitle')
          const message =
            kind === 'overdue'
              ? t('overdueMessage', {
                  debt: item.debt.name,
                  amount: amount.toFixed(2),
                  currency: item.debt.currency,
                })
              : daysUntilDue === 0
                ? t('dueTodayMessage', {
                    debt: item.debt.name,
                    amount: amount.toFixed(2),
                    currency: item.debt.currency,
                  })
                : t('upcomingMessage', {
                    debt: item.debt.name,
                    amount: amount.toFixed(2),
                    currency: item.debt.currency,
                    days: daysUntilDue,
                  })

          await prisma.notification.create({
            data: {
              userId: user.id,
              title,
              message,
              type: kind === 'overdue' ? 'error' : 'payment',
              actionUrl: `/debts/${item.debt.id}`,
              metadata: JSON.stringify({
                kind: 'debt',
                debtKey,
                debtId: item.debt.id,
                scheduleItemId: item.id,
                dueDate: item.dueDate,
                amount,
                daysUntilDue,
              }),
            },
          })

          await sendPushToUser(user.id, {
            title,
            body: message,
            url: `/debts/${item.debt.id}`,
            tag: `debt-installment-${item.id}`,
          })

          if (!wantsEmail) continue

          const emailResult = await sendPaymentReminderEmail({
            email: user.email,
            userName: user.name || undefined,
            expenseTitle: item.debt.name,
            amount,
            currency: item.debt.currency,
            dueDate: new Date(item.dueDate),
            daysUntilDue,
          })

          if (emailResult.success) {
            sentCount++
          } else {
            errors.push(
              `Failed to send debt email to ${user.email} for ${item.debt.name}: ${emailResult.error}`
            )
          }
        }
      } catch (error) {
        errors.push(
          `Error processing debt notifications for user ${user.email}: ${error instanceof Error ? error.message : 'Unknown error'}`
        )
      }
    }

    return { success: true, sentCount, errors }
  } catch (error) {
    console.error('Error in sendUpcomingDebtNotifications:', error)
    return {
      success: false,
      sentCount,
      errors: [
        ...errors,
        error instanceof Error ? error.message : 'Unknown error occurred',
      ],
    }
  }
}

/**
 * Goal milestone (Phase 3): a non-reserve goal reached its target.
 * In-app + email + best-effort push. Called from contributeToGoal.
 */
export async function notifyGoalAchieved(
  userId: string,
  goalName: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const t = await getServerTranslator('GoalNotifications')
    const title = t('achievedTitle')
    const message = t('achievedMessage', { goal: goalName })

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: 'success',
        actionUrl: '/goals',
        metadata: JSON.stringify({ kind: 'goal-achieved', goalName }),
      },
    })

    await sendPushToUser(userId, { title, body: message, url: '/goals' })

    const user = await getEmailRecipient(userId)
    if (user) {
      await sendGoalMilestoneEmail({
        email: user.email,
        userName: user.name || undefined,
        subject: title,
        heading: title,
        body: message,
      })
    }

    return { success: true }
  } catch (error) {
    console.error('Error in notifyGoalAchieved:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Reserve milestone (Phase 3): the emergency fund filled its current stage.
 * Stage 1 → also nudges toward the 3-month stage. In-app + email + push.
 */
export async function notifyReserveStageReached(
  userId: string,
  stage: number
): Promise<{ success: boolean; error?: string }> {
  try {
    const t = await getServerTranslator('GoalNotifications')
    const title = t('reserveStageTitle', { stage })
    const message =
      stage === 1 ? t('reserveStage1Message') : t('reserveStage3Message')

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: 'success',
        actionUrl: '/goals',
        metadata: JSON.stringify({ kind: 'reserve-stage', stage }),
      },
    })

    await sendPushToUser(userId, { title, body: message, url: '/goals' })

    const user = await getEmailRecipient(userId)
    if (user) {
      await sendGoalMilestoneEmail({
        email: user.email,
        userName: user.name || undefined,
        subject: title,
        heading: title,
        body: message,
      })
    }

    return { success: true }
  } catch (error) {
    console.error('Error in notifyReserveStageReached:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Reserve withdrawal (Phase 3): money taken out of the emergency fund, with the
 * mandatory reason recorded. In-app only (a deliberate, logged action).
 */
export async function notifyReserveWithdrawal(
  userId: string,
  input: { goalName: string; amount: number; currency: string; reason: string }
): Promise<{ success: boolean; error?: string }> {
  try {
    const t = await getServerTranslator('GoalNotifications')
    const title = t('withdrawTitle')
    const message = t('withdrawMessage', {
      goal: input.goalName,
      amount: input.amount.toFixed(2),
      currency: input.currency,
      reason: input.reason,
    })

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: 'warning',
        actionUrl: '/goals',
        metadata: JSON.stringify({
          kind: 'goal-withdrawal',
          reason: input.reason,
          amount: input.amount,
        }),
      },
    })

    return { success: true }
  } catch (error) {
    console.error('Error in notifyReserveWithdrawal:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Reserve target changed (Phase 3): the auto-computed target moved by >±10%.
 * In-app only, with a short explanation. Called from recalcReserveTargetForUser.
 */
export async function notifyReserveTargetChanged(
  userId: string,
  input: { oldTarget: number; newTarget: number; currency: string }
): Promise<{ success: boolean; error?: string }> {
  try {
    const t = await getServerTranslator('GoalNotifications')
    const increased = input.newTarget > input.oldTarget
    const title = t('reserveTargetTitle')
    const message = t(
      increased ? 'reserveTargetUpMessage' : 'reserveTargetDownMessage',
      {
        oldTarget: input.oldTarget.toFixed(2),
        newTarget: input.newTarget.toFixed(2),
        currency: input.currency,
      }
    )

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: 'info',
        actionUrl: '/goals',
        metadata: JSON.stringify({
          kind: 'reserve-target-changed',
          oldTarget: input.oldTarget,
          newTarget: input.newTarget,
        }),
      },
    })

    return { success: true }
  } catch (error) {
    console.error('Error in notifyReserveTargetChanged:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Category soft-limit warning (Phase 1).
 * Fires when the current-month spend crosses 80% or 100% of the category's
 * monthly limit. Max ONE notification per threshold per category per month —
 * dedup state lives in Notification.metadata (limitKey marker).
 */
export async function notifyCategoryLimitThreshold(
  userId: string,
  category: { id: string; name: string },
  status: { spent: number; limit: number; ratio: number },
  currency: string
): Promise<{ success: boolean; notified: boolean; error?: string }> {
  try {
    const threshold = status.ratio > 1 ? 100 : status.ratio >= 0.8 ? 80 : null
    if (threshold === null) {
      return { success: true, notified: false }
    }

    const now = new Date()
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const limitKey = `${category.id}:${threshold}:${monthKey}`

    // Dedup: at most one notification per threshold per category per month
    const existing = await prisma.notification.findFirst({
      where: {
        userId,
        metadata: { contains: `"limitKey":"${limitKey}"` },
      },
      select: { id: true },
    })

    if (existing) {
      return { success: true, notified: false }
    }

    const percent = Math.round(status.ratio * 100)
    const isOver = threshold === 100
    const t = await getServerTranslator('CategoryLimitAlert')
    const title = isOver
      ? t('titleOver', { category: category.name })
      : t('titleWarn', { category: category.name })
    const message = t('message', {
      category: category.name,
      spent: status.spent.toFixed(2),
      limit: status.limit.toFixed(2),
      currency,
      percent,
    })

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: isOver ? 'error' : 'warning',
        actionUrl: '/expenses?tab=categories',
        metadata: JSON.stringify({
          kind: 'category-limit',
          limitKey,
          categoryId: category.id,
          threshold,
          spent: status.spent,
          limit: status.limit,
        }),
      },
    })

    // Best-effort push; failures must not block the expense write
    await sendPushToUser(userId, {
      title,
      body: message,
      url: '/expenses?tab=categories',
      tag: `category-limit-${category.id}`,
    })

    const user = await getEmailRecipient(userId)

    if (user) {
      await sendCategoryLimitEmail({
        email: user.email,
        userName: user.name || undefined,
        categoryName: category.name,
        spent: status.spent,
        limit: status.limit,
        currency,
        percent,
      })
    }

    return { success: true, notified: true }
  } catch (error) {
    console.error('Error in notifyCategoryLimitThreshold:', error)
    return {
      success: false,
      notified: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

// --- Phase 4: monthly-plan rhythm --------------------------------------------

/**
 * "Your plan is ready" digest (§7 / ს1) — sent on the 1st after generation.
 * In-app + email + push, pointing to /plan to confirm.
 */
export async function notifyPlanReady(
  userId: string,
  input: { month: string; safeToSpend: string }
): Promise<{ success: boolean; error?: string }> {
  try {
    const t = await getServerTranslator('PlanNotifications')
    const title = t('readyTitle', { month: input.month })
    const message = t('readyMessage', { amount: input.safeToSpend })

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: 'info',
        actionUrl: '/plan',
        metadata: JSON.stringify({ kind: 'plan-ready', month: input.month }),
      },
    })
    await sendPushToUser(userId, { title, body: message, url: '/plan' })

    const user = await getEmailRecipient(userId)
    if (user) {
      await sendGoalMilestoneEmail({
        email: user.email,
        userName: user.name || undefined,
        subject: title,
        heading: title,
        body: message,
      })
    }
    return { success: true }
  } catch (error) {
    console.error('Error in notifyPlanReady:', error)
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
  }
}

/**
 * "Time to close the month" reminder (§7 / ს4) — sent in the last days of a
 * month that still has a confirmed (unclosed) plan. In-app + email + push.
 */
export async function notifyMonthCloseReminder(
  userId: string,
  input: { month: string }
): Promise<{ success: boolean; error?: string }> {
  try {
    const t = await getServerTranslator('PlanNotifications')
    const title = t('closeReminderTitle', { month: input.month })
    const message = t('closeReminderMessage')

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: 'info',
        actionUrl: '/plan',
        metadata: JSON.stringify({ kind: 'plan-close-reminder', month: input.month }),
      },
    })
    await sendPushToUser(userId, {
      title,
      body: message,
      url: '/plan',
      tag: `month-close-${input.month}`,
    })

    const user = await getEmailRecipient(userId)
    if (user) {
      await sendGoalMilestoneEmail({
        email: user.email,
        userName: user.name || undefined,
        subject: title,
        heading: title,
        body: message,
      })
    }
    return { success: true }
  } catch (error) {
    console.error('Error in notifyMonthCloseReminder:', error)
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
  }
}

/**
 * "Month closed" summary digest (§7 / ს4) — sent after the cron auto-closes an
 * elapsed month the user never closed manually. In-app + email + push, carrying
 * the honest verdict and the net-position change. `netChange` is pre-formatted
 * in the user's default currency by the caller.
 */
export async function notifyMonthClosed(
  userId: string,
  input: {
    month: string
    verdict: 'FORWARD' | 'BACK' | 'FLAT'
    netChange: string
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const [t, tv] = await Promise.all([
      getServerTranslator('PlanNotifications'),
      getServerTranslator('Verdict'),
    ])
    const verdictWord = tv(
      input.verdict === 'FORWARD' ? 'forward' : input.verdict === 'BACK' ? 'back' : 'flat'
    )
    const title = t('closedTitle', { month: input.month, verdict: verdictWord })
    const message = t('closedMessage', { amount: input.netChange })

    await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: input.verdict === 'BACK' ? 'warning' : 'success',
        actionUrl: '/plan',
        metadata: JSON.stringify({ kind: 'plan-closed', month: input.month, verdict: input.verdict }),
      },
    })
    await sendPushToUser(userId, { title, body: message, url: '/plan' })

    const user = await getEmailRecipient(userId)
    if (user) {
      await sendGoalMilestoneEmail({
        email: user.email,
        userName: user.name || undefined,
        subject: title,
        heading: title,
        body: message,
      })
    }
    return { success: true }
  } catch (error) {
    console.error('Error in notifyMonthClosed:', error)
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
  }
}
