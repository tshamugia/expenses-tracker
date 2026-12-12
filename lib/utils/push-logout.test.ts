import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { unsubscribeThisDeviceFromPush } from './push-logout'

const ENDPOINT = 'https://push.example.com/endpoint-1'

function mockServiceWorker(subscription: { endpoint: string; unsubscribe: () => Promise<boolean> } | null) {
  const getSubscription = vi.fn().mockResolvedValue(subscription)
  const getRegistration = vi.fn().mockResolvedValue({ pushManager: { getSubscription } })
  Object.defineProperty(navigator, 'serviceWorker', {
    value: { getRegistration },
    configurable: true,
  })
  return { getRegistration, getSubscription }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  // @ts-expect-error -- test cleanup of the stubbed property
  delete navigator.serviceWorker
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('unsubscribeThisDeviceFromPush', () => {
  it('removes the subscription on the server, then in the browser', async () => {
    const order: string[] = []
    const unsubscribe = vi.fn(async () => {
      order.push('browser')
      return true
    })
    mockServiceWorker({ endpoint: ENDPOINT, unsubscribe })
    const removeOnServer = vi.fn(async () => {
      order.push('server')
    })

    const result = await unsubscribeThisDeviceFromPush(removeOnServer)

    expect(result).toBe(true)
    expect(removeOnServer).toHaveBeenCalledWith(ENDPOINT)
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['server', 'browser'])
  })

  it('still unsubscribes the browser when the server call fails', async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true)
    mockServiceWorker({ endpoint: ENDPOINT, unsubscribe })

    const result = await unsubscribeThisDeviceFromPush(vi.fn().mockRejectedValue(new Error('offline')))

    expect(result).toBe(true)
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('does nothing when this device has no push subscription', async () => {
    mockServiceWorker(null)
    const removeOnServer = vi.fn()

    expect(await unsubscribeThisDeviceFromPush(removeOnServer)).toBe(false)
    expect(removeOnServer).not.toHaveBeenCalled()
  })

  it('does nothing when service workers are unsupported', async () => {
    const removeOnServer = vi.fn()
    expect(await unsubscribeThisDeviceFromPush(removeOnServer)).toBe(false)
    expect(removeOnServer).not.toHaveBeenCalled()
  })

  it('gives up after the timeout so logout never hangs', async () => {
    vi.useFakeTimers()
    mockServiceWorker({ endpoint: ENDPOINT, unsubscribe: vi.fn().mockResolvedValue(true) })
    const removeOnServer = vi.fn(() => new Promise(() => {})) // never settles

    const pending = unsubscribeThisDeviceFromPush(removeOnServer, 3000)
    await vi.advanceTimersByTimeAsync(3000)

    expect(await pending).toBe(false)
  })

  it('swallows browser errors (logout continues)', async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { getRegistration: vi.fn().mockRejectedValue(new Error('boom')) },
      configurable: true,
    })

    expect(await unsubscribeThisDeviceFromPush(vi.fn())).toBe(false)
  })
})
