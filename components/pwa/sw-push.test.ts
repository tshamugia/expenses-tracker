import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

type Listener = (event: unknown) => void

/** Load public/sw.js with a stub `self` and return its push handler. */
function loadPushHandler() {
  const listeners: Record<string, Listener> = {}
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const self = {
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = fn
    },
    registration: { showNotification },
    location: { origin: 'https://app.example.com' },
  }
  const code = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8')
  runInNewContext(code, { self, URL })
  const push = (payload: unknown) =>
    listeners.push({
      data: { json: () => payload, text: () => JSON.stringify(payload) },
      waitUntil: () => {},
    })
  return { push, showNotification }
}

describe('service worker push handler', () => {
  it('uses the payload tag so a newer reminder replaces the older one, and re-alerts', () => {
    const { push, showNotification } = loadPushHandler()

    push({ title: 'Payment Reminder', body: 'Rent', url: '/expenses', tag: 'payment-p1' })

    expect(showNotification).toHaveBeenCalledWith(
      'Payment Reminder',
      expect.objectContaining({ tag: 'payment-p1', renotify: true, body: 'Rent' })
    )
  })

  it('sets neither tag nor renotify for an untagged notification', () => {
    const { push, showNotification } = loadPushHandler()

    push({ title: 'Goal reached', body: 'Laptop' })

    const options = showNotification.mock.calls[0][1]
    expect(options).not.toHaveProperty('tag')
    expect(options).not.toHaveProperty('renotify')
  })
})
