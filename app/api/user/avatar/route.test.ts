import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAuth, mockPrisma } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockPrisma: { user: { findUnique: vi.fn() } },
}))

vi.mock('@/auth', () => ({ auth: mockAuth }))
vi.mock('@/lib/db/prisma', () => ({ default: mockPrisma }))

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
})

describe('GET /api/user/avatar', () => {
  it('requires a signed-in user', async () => {
    mockAuth.mockResolvedValue(null)
    const res = await GET()
    expect(res.status).toBe(401)
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled()
  })

  it("serves the signed-in user's own stored avatar bytes", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ image: 'data:image/png;base64,iVBORw0KGgo=' })

    const res = await GET()

    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { image: true },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('image/png')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from('iVBORw0KGgo=', 'base64'))
  })

  it('returns 404 when there is no stored data-URL avatar', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ image: 'https://lh3.googleusercontent.com/a' })
    expect((await GET()).status).toBe(404)
    mockPrisma.user.findUnique.mockResolvedValue({ image: null })
    expect((await GET()).status).toBe(404)
  })
})
