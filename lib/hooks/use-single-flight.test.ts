import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useSingleFlight } from './use-single-flight'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

describe('useSingleFlight', () => {
  it('ignores a second call while the first is still running (double-click)', async () => {
    const { result } = renderHook(() => useSingleFlight())
    const gate = deferred()
    const fn = vi.fn(() => gate.promise)

    const first = result.current(fn)
    const second = result.current(fn)
    gate.resolve()
    await Promise.all([first, second])

    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('runs again once the previous call has finished', async () => {
    const { result } = renderHook(() => useSingleFlight())
    const fn = vi.fn(async () => {})

    await result.current(fn)
    await result.current(fn)

    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('releases the guard when the call throws', async () => {
    const { result } = renderHook(() => useSingleFlight())

    await expect(result.current(async () => { throw new Error('boom') })).rejects.toThrow('boom')
    const fn = vi.fn(async () => {})
    await result.current(fn)

    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('guards different keys independently', async () => {
    const { result } = renderHook(() => useSingleFlight())
    const gate = deferred()
    const a = vi.fn(() => gate.promise)
    const b = vi.fn(async () => {})

    const pending = result.current(a, 'exp-1')
    await result.current(b, 'exp-2')
    gate.resolve()
    await pending

    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)
  })
})
