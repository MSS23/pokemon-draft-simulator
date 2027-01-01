import { unstable_rethrow } from 'next/navigation'
import { NextResponse } from 'next/server'
import { createLogger } from '@/lib/logger'

/**
 * Wraps a route handler so that anything it throws (Clerk down, service key missing) is logged
 * and answered as JSON, never as Next's empty 500. Internal text stays in the log.
 */
export function guarded<A extends unknown[], R extends Response>(scope: string, handler: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R | NextResponse> => {
    try {
      return await handler(...args)
    } catch (err) {
      unstable_rethrow(err) // Next's own control flow (dynamic rendering, redirects)
      createLogger(scope).error('Request failed', { error: err instanceof Error ? err.message : String(err) })
      return NextResponse.json(
        { error: 'This is not available right now. Please try again in a moment.' },
        { status: 503, headers: { 'Retry-After': '10', 'Cache-Control': 'no-store' } },
      )
    }
  }
}
