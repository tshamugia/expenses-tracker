import { describe, expect, it } from 'vitest'
import config from './next.config'

describe('next.config headers', () => {
  it('forbids framing on every route, including the OAuth consent page', async () => {
    const rules = (await config.headers?.()) ?? []
    const global = rules.find((rule) => rule.source === '/:path*')
    expect(global?.headers).toEqual(
      expect.arrayContaining([
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        { key: 'X-Frame-Options', value: 'DENY' },
      ])
    )
  })

  it('keeps the service-worker headers', async () => {
    const rules = (await config.headers?.()) ?? []
    expect(rules.find((rule) => rule.source === '/sw.js')?.headers).toEqual(
      expect.arrayContaining([{ key: 'Service-Worker-Allowed', value: '/' }])
    )
  })
})
