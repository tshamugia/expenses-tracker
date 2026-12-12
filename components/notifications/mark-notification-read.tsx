'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { markNotificationAsRead } from '@/lib/actions/notification-actions'

/**
 * Marks a notification as read once the detail page has been shown.
 *
 * The write goes through the Server Action (not during the page render),
 * because revalidatePath is only allowed inside an action — calling it while
 * a Server Component renders throws. After the action succeeds the page is
 * refreshed so the status reads "Read".
 */
export function MarkNotificationRead({ notificationId }: { notificationId: string }) {
  const router = useRouter()
  const sent = useRef(false)

  useEffect(() => {
    if (sent.current) return
    sent.current = true

    markNotificationAsRead(notificationId)
      .then((result) => {
        if (result.success) router.refresh()
      })
      .catch((error) => {
        console.error('Failed to mark notification as read:', error)
      })
  }, [notificationId, router])

  return null
}
