/**
 * Client-side: stop this device's Web Push subscription before signing out,
 * so the browser no longer receives the signed-out user's reminders.
 *
 * Best-effort and bounded in time: logout must never hang or fail because of
 * push. The server copy is removed first (while the session is still valid),
 * then the browser subscription itself, so even if the server call fails the
 * old endpoint is dead and the server prunes it on the next send (410).
 */

const DEFAULT_TIMEOUT_MS = 3000

export async function unsubscribeThisDeviceFromPush(
  removeOnServer: (endpoint: string) => Promise<unknown>,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false
  }

  const work = async (): Promise<boolean> => {
    // getRegistration() (unlike .ready) resolves even without a service worker
    const registration = await navigator.serviceWorker.getRegistration()
    const subscription = await registration?.pushManager?.getSubscription()
    if (!subscription) return false

    try {
      await removeOnServer(subscription.endpoint)
    } catch (error) {
      console.error('Failed to remove push subscription on the server:', error)
    }
    return subscription.unsubscribe()
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs)
  })

  try {
    return await Promise.race([work(), timeout])
  } catch (error) {
    console.error('Failed to unsubscribe this device from push:', error)
    return false
  } finally {
    clearTimeout(timer)
  }
}
