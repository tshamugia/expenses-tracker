'use server'

/**
 * Server Actions for Notifications
 * BUSINESS LOGIC LAYER
 * - Handle notification CRUD operations
 * - Mark notifications as read
 * - Get notification counts
 */

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/db/prisma'
import { getAuthUserId } from '@/lib/auth/get-session'
import { actionFailure } from '@/i18n/action-messages'
import type {
  Notification,
  CreateNotificationInput,
  NotificationStats,
  ActionResult,
} from '@/types/notification-types'

/**
 * Helper function to get the current authenticated user ID
 */
async function getCurrentUserId(): Promise<string> {
  return await getAuthUserId()
}

/**
 * Get all notifications for the current user
 */
export async function getUserNotifications(
  limit?: number
): Promise<ActionResult<Notification[]>> {
  try {
    const userId = await getCurrentUserId()

    const notifications = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      ...(limit && { take: limit }),
    })

    return {
      success: true,
      data: notifications as Notification[],
    }
  } catch (error) {
    console.error('Error in getUserNotifications:', error)
    return await actionFailure('notificationsLoadFailed')
  }
}

/**
 * Get a single notification by ID
 */
export async function getNotificationById(
  notificationId: string
): Promise<ActionResult<Notification>> {
  try {
    const userId = await getCurrentUserId()

    const notification = await prisma.notification.findFirst({
      where: {
        id: notificationId,
        userId, // Ensure user owns the notification
      },
    })

    if (!notification) {
      return await actionFailure('notificationNotFound')
    }

    return {
      success: true,
      data: notification as Notification,
    }
  } catch (error) {
    console.error('Error in getNotificationById:', error)
    return await actionFailure('notificationLoadFailed')
  }
}

/**
 * Get notification statistics (total and unread count)
 */
export async function getNotificationStats(): Promise<
  ActionResult<NotificationStats>
> {
  try {
    const userId = await getCurrentUserId()

    const [total, unread] = await Promise.all([
      prisma.notification.count({
        where: { userId },
      }),
      prisma.notification.count({
        where: { userId, isRead: false },
      }),
    ])

    return {
      success: true,
      data: { total, unread },
    }
  } catch (error) {
    console.error('Error in getNotificationStats:', error)
    return await actionFailure('notificationStatsFailed')
  }
}

/**
 * Mark a notification as read
 */
export async function markNotificationAsRead(
  notificationId: string
): Promise<ActionResult<Notification>> {
  try {
    const userId = await getCurrentUserId()

    const notification = await prisma.notification.update({
      where: {
        id: notificationId,
        userId, // Ensure user owns the notification
      },
      data: {
        isRead: true,
      },
    })

    revalidatePath('/notifications')

    return {
      success: true,
      data: notification as Notification,
    }
  } catch (error) {
    console.error('Error in markNotificationAsRead:', error)
    return await actionFailure('markReadFailed')
  }
}

/**
 * Mark all notifications as read
 */
export async function markAllNotificationsAsRead(): Promise<
  ActionResult<{ count: number }>
> {
  try {
    const userId = await getCurrentUserId()

    const result = await prisma.notification.updateMany({
      where: {
        userId,
        isRead: false,
      },
      data: {
        isRead: true,
      },
    })

    revalidatePath('/notifications')

    return {
      success: true,
      data: { count: result.count },
    }
  } catch (error) {
    console.error('Error in markAllNotificationsAsRead:', error)
    return await actionFailure('markAllReadFailed')
  }
}

/**
 * Delete a notification
 */
export async function deleteNotification(
  notificationId: string
): Promise<ActionResult<{ message: string }>> {
  try {
    const userId = await getCurrentUserId()

    await prisma.notification.delete({
      where: {
        id: notificationId,
        userId, // Ensure user owns the notification
      },
    })

    revalidatePath('/notifications')

    return {
      success: true,
      data: { message: 'Notification deleted successfully' },
    }
  } catch (error) {
    console.error('Error in deleteNotification:', error)
    return await actionFailure('deleteNotificationFailed')
  }
}

/**
 * Delete all read notifications
 */
export async function deleteAllReadNotifications(): Promise<
  ActionResult<{ count: number }>
> {
  try {
    const userId = await getCurrentUserId()

    const result = await prisma.notification.deleteMany({
      where: {
        userId,
        isRead: true,
      },
    })

    revalidatePath('/notifications')

    return {
      success: true,
      data: { count: result.count },
    }
  } catch (error) {
    console.error('Error in deleteAllReadNotifications:', error)
    return await actionFailure('deleteReadFailed')
  }
}

/**
 * Create a notification (for testing/demo purposes)
 */
export async function createNotification(
  input: CreateNotificationInput
): Promise<ActionResult<Notification>> {
  try {
    const userId = await getCurrentUserId()

    const notification = await prisma.notification.create({
      data: {
        userId,
        title: input.title,
        message: input.message,
        type: input.type || 'info',
        actionUrl: input.actionUrl || null,
        metadata: input.metadata ? JSON.stringify(input.metadata) : null,
      },
    })

    revalidatePath('/notifications')

    return {
      success: true,
      data: notification as Notification,
    }
  } catch (error) {
    console.error('Error in createNotification:', error)
    return await actionFailure('createNotificationFailed')
  }
}
