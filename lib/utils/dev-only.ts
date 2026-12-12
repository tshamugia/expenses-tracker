import { NextResponse } from 'next/server'

/**
 * Debug routes (app/api/test-*) are for local development only. In production
 * they answer 404 so they can't be used to trigger emails or probe services.
 */
export function devOnlyGuard(): NextResponse | null {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  return null
}
