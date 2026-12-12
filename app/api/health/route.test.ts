import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPrisma } = vi.hoisted(() => ({ mockPrisma: { $queryRaw: vi.fn() } }))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('GET /api/health', () => {
  it('reports healthy when the database answers', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }])
    const res = await GET()
    expect(res.status).toBe(200)
    expect((await res.json()).status).toBe('healthy')
  })

  it('does not echo the database error text', async () => {
    mockPrisma.$queryRaw.mockRejectedValue(new Error('password authentication failed for user "x" at db.internal:5432'))
    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(503)
    expect(body.status).toBe('unhealthy')
    expect(JSON.stringify(body)).not.toContain('db.internal')
    expect(body).not.toHaveProperty('error')
  })
})
