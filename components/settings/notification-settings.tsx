'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Mail, Bell, Clock, Loader2 } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { updateUserSettings } from '@/lib/actions/settings-actions'
import { subscribeToPush, unsubscribeFromPush } from '@/lib/actions/push-actions'
import { urlBase64ToUint8Array, serializeSubscription } from '@/lib/utils/push-helpers'
import { NOTIFY_BEFORE_DAYS_OPTIONS } from '@/lib/utils/settings-validation'
import type { UserSettings } from '@/types/settings-types'

interface NotificationSettingsProps {
  settings: UserSettings
}

export function NotificationSettings({ settings }: NotificationSettingsProps) {
  const t = useTranslations('NotificationSettings')
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(false)
  const [emailEnabled, setEmailEnabled] = useState(settings.emailEnabled)

  // Reminder lead time (days before the due date)
  const [notifyBeforeDays, setNotifyBeforeDays] = useState(settings.notifyBeforeDays)
  const [isLeadTimeLoading, setIsLeadTimeLoading] = useState(false)
  // Keep a stored value outside the offered range selectable instead of hiding it
  const leadTimeOptions = NOTIFY_BEFORE_DAYS_OPTIONS.includes(settings.notifyBeforeDays)
    ? NOTIFY_BEFORE_DAYS_OPTIONS
    : [...NOTIFY_BEFORE_DAYS_OPTIONS, settings.notifyBeforeDays]

  // Push notification state
  const [pushSupported, setPushSupported] = useState(false)
  const [pushEnabled, setPushEnabled] = useState(settings.pushEnabled)
  const [isPushLoading, setIsPushLoading] = useState(false)

  useEffect(() => {
    setPushSupported(
      typeof window !== 'undefined' &&
        'serviceWorker' in navigator &&
        'PushManager' in window &&
        'Notification' in window
    )
  }, [])

  const handleToggle = async (enabled: boolean) => {
    setIsLoading(true)
    setEmailEnabled(enabled)

    try {
      const result = await updateUserSettings({
        emailEnabled: enabled,
      })

      if (result.success) {
        toast.success(enabled ? t('emailEnabled') : t('emailDisabled'))
        router.refresh()
      } else {
        toast.error(t('updateFailed'))
        // Revert on error
        setEmailEnabled(!enabled)
      }
    } catch (error) {
      toast.error(t('updateFailed'))
      console.error('Notification settings error:', error)
      // Revert on error
      setEmailEnabled(!enabled)
    } finally {
      setIsLoading(false)
    }
  }

  const handleLeadTimeChange = async (days: number) => {
    const previous = notifyBeforeDays
    setIsLeadTimeLoading(true)
    setNotifyBeforeDays(days)

    try {
      const result = await updateUserSettings({ notifyBeforeDays: days })

      if (result.success) {
        toast.success(t('leadTimeSaved', { days }))
        router.refresh()
      } else {
        toast.error(t('updateFailed'))
        setNotifyBeforeDays(previous)
      }
    } catch (error) {
      toast.error(t('updateFailed'))
      console.error('Reminder lead time error:', error)
      setNotifyBeforeDays(previous)
    } finally {
      setIsLeadTimeLoading(false)
    }
  }

  const handlePushToggle = async (enabled: boolean) => {
    setIsPushLoading(true)
    try {
      if (enabled) {
        await enablePush()
      } else {
        await disablePush()
      }
    } catch (error) {
      console.error('Push settings error:', error)
      toast.error(error instanceof Error ? error.message : t('pushUpdateFailed'))
      setPushEnabled(!enabled)
    } finally {
      setIsPushLoading(false)
    }
  }

  const enablePush = async () => {
    const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
    if (!vapidKey) {
      throw new Error(t('pushNotConfigured'))
    }

    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      throw new Error(t('pushPermissionDenied'))
    }

    const registration = await navigator.serviceWorker.ready
    const existing = await registration.pushManager.getSubscription()
    const subscription =
      existing ||
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      }))

    const result = await subscribeToPush(serializeSubscription(subscription))
    if (!result.success) {
      throw new Error(t('pushUpdateFailed'))
    }

    setPushEnabled(true)
    toast.success(t('pushEnabled'))
    router.refresh()
  }

  const disablePush = async () => {
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.getSubscription()

    if (subscription) {
      await unsubscribeFromPush(subscription.endpoint)
      await subscription.unsubscribe()
    } else {
      // No browser subscription, but clear the server preference anyway.
      await unsubscribeFromPush('')
    }

    setPushEnabled(false)
    toast.success(t('pushDisabled'))
    router.refresh()
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5" />
            {t('leadTimeTitle')}
          </CardTitle>
          <CardDescription>{t('leadTimeDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between space-x-4">
            <Label htmlFor="notify-before-days" className="text-base">
              {t('leadTimeLabel')}
            </Label>
            <div className="flex items-center gap-2">
              {isLeadTimeLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              <select
                id="notify-before-days"
                value={notifyBeforeDays}
                onChange={(e) => handleLeadTimeChange(Number(e.target.value))}
                disabled={isLeadTimeLoading}
                className="h-10 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {leadTimeOptions.map((days) => (
                  <option key={days} value={days}>
                    {t('leadTimeOption', { days })}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            {t('emailTitle')}
          </CardTitle>
          <CardDescription>{t('emailDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between space-x-4">
            <div className="flex-1 space-y-1">
              <Label htmlFor="email-notifications" className="text-base">
                {t('emailLabel')}
              </Label>
              <p className="text-sm text-muted-foreground">{t('emailHint')}</p>
            </div>
            <div className="flex items-center gap-2">
              {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              <Switch
                id="email-notifications"
                checked={emailEnabled}
                onCheckedChange={handleToggle}
                disabled={isLoading}
              />
            </div>
          </div>

          {emailEnabled && (
            <div className="rounded-lg bg-muted p-4">
              <p className="text-sm font-medium mb-2">{t('youWillReceive')}</p>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li className="flex items-center gap-2">
                  <span className="text-primary">•</span>
                  {t('itemUpcoming')}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-primary">•</span>
                  {t('itemOverdue')}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-primary">•</span>
                  {t('itemRecurring')}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-primary">•</span>
                  {t('itemMonthly')}
                </li>
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" />
            {t('pushTitle')}
          </CardTitle>
          <CardDescription>{t('pushDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between space-x-4">
            <div className="flex-1 space-y-1">
              <Label htmlFor="push-notifications" className="text-base">
                {t('pushLabel')}
              </Label>
              <p className="text-sm text-muted-foreground">
                {pushSupported ? t('pushHintSupported') : t('pushHintUnsupported')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {isPushLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              <Switch
                id="push-notifications"
                checked={pushEnabled}
                onCheckedChange={handlePushToggle}
                disabled={isPushLoading || !pushSupported}
              />
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
