'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, Trash2, Filter } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { NotificationItem } from './notification-item'
import {
  markAllNotificationsAsRead,
  deleteAllReadNotifications,
} from '@/lib/actions/notification-actions'
import type { Notification, NotificationType } from '@/types/notification-types'

type NotificationFilter = 'all' | 'unread' | NotificationType

interface NotificationListProps {
  notifications: Notification[]
}

export function NotificationList({ notifications }: NotificationListProps) {
  const router = useRouter()
  const t = useTranslations('Notifications.list')
  const tType = useTranslations('Notifications.types')
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false)
  const [isDeletingRead, setIsDeletingRead] = useState(false)
  const [filter, setFilter] = useState<NotificationFilter>('all')

  const handleMarkAllRead = async () => {
    setIsMarkingAllRead(true)
    try {
      const result = await markAllNotificationsAsRead()
      if (result.success) {
        toast.success(t('markedRead', { count: result.data.count }))
        router.refresh()
      } else {
        toast.error(result.error)
      }
    } catch {
      toast.error(t('markReadFailed'))
    } finally {
      setIsMarkingAllRead(false)
    }
  }

  const handleDeleteAllRead = async () => {
    setIsDeletingRead(true)
    try {
      const result = await deleteAllReadNotifications()
      if (result.success) {
        toast.success(t('deletedRead', { count: result.data.count }))
        router.refresh()
      } else {
        toast.error(result.error)
      }
    } catch {
      toast.error(t('deleteReadFailed'))
    } finally {
      setIsDeletingRead(false)
    }
  }

  const filteredNotifications = notifications.filter((notification) => {
    if (filter === 'all') return true
    if (filter === 'unread') return !notification.isRead
    return notification.type === filter
  })

  const unreadCount = notifications.filter((n) => !n.isRead).length
  const readCount = notifications.filter((n) => n.isRead).length

  return (
    <div className="space-y-4">
      {/* Actions Bar */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-4 py-4">
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <Filter className="h-4 w-4 shrink-0 text-muted-foreground" />
            <Select value={filter} onValueChange={(value) => setFilter(value as NotificationFilter)}>
              <SelectTrigger className="w-full sm:w-[180px]">
                <SelectValue placeholder={t('filterPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filterAll', { count: notifications.length })}</SelectItem>
                <SelectItem value="unread">{t('filterUnread', { count: unreadCount })}</SelectItem>
                <SelectItem value="info">{tType('info')}</SelectItem>
                <SelectItem value="success">{tType('success')}</SelectItem>
                <SelectItem value="warning">{tType('warning')}</SelectItem>
                <SelectItem value="error">{tType('error')}</SelectItem>
                <SelectItem value="payment">{tType('payment')}</SelectItem>
                <SelectItem value="expense">{tType('expense')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex-1" />

          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleMarkAllRead}
              disabled={isMarkingAllRead || unreadCount === 0}
            >
              <Check className="mr-2 h-4 w-4" />
              {t('markAllRead')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDeleteAllRead}
              disabled={isDeletingRead || readCount === 0}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {t('deleteRead')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Notifications List */}
      {filteredNotifications.length > 0 ? (
        <div className="space-y-3">
          {filteredNotifications.map((notification) => (
            <NotificationItem key={notification.id} notification={notification} />
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <div className="text-center space-y-2">
              <p className="text-lg font-medium">{t('emptyTitle')}</p>
              <p className="text-sm text-muted-foreground">
                {filter === 'unread'
                  ? t('emptyUnread')
                  : filter === 'all'
                  ? t('emptyAll')
                  : t('emptyType', { type: tType(filter) })}
              </p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
