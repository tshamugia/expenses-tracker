'use client'

import { useCallback, useRef } from 'react'

/**
 * Guard against double submits. `isPending` / `isSubmitting` state disables a
 * button only after React re-renders, so two clicks (or a click plus Enter)
 * in the same frame both reach the handler. A ref is updated synchronously,
 * so while `fn` is running a second call with the same key returns at once.
 *
 * Pass a key to guard items separately (e.g. one per expense row); calls
 * without a key share one guard.
 */
export function useSingleFlight() {
  const inFlight = useRef(new Set<string>())

  return useCallback(async (fn: () => Promise<void>, key = ''): Promise<void> => {
    if (inFlight.current.has(key)) return
    inFlight.current.add(key)
    try {
      await fn()
    } finally {
      inFlight.current.delete(key)
    }
  }, [])
}
