import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest'
import { render } from '@testing-library/react'

// I-01: route error boundaries swallow errors (React does not rethrow), so they must report to Sentry.
const captureException = vi.fn()
vi.mock('@sentry/nextjs', () => ({ init: vi.fn(), captureRouterTransitionStart: vi.fn(), captureException: (e: unknown) => captureException(e) }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }) }))

import RootError from '@/app/error'
import DraftError from '@/app/draft/[id]/error'
import LeagueError from '@/app/league/[id]/error'

describe('route error boundaries report to Sentry', () => {
  // Sentry loads on the production site only.
  const original = window.location
  beforeAll(() => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://key@sentry.test/1')
    Object.defineProperty(window, 'location', { value: { ...original, hostname: 'draftpokemon.com' }, writable: true, configurable: true })
  })
  afterAll(() => {
    vi.unstubAllEnvs()
    Object.defineProperty(window, 'location', { value: original, writable: true, configurable: true })
  })

  it.each([
    ['root', RootError],
    ['draft', DraftError],
    ['league', LeagueError],
  ])('%s boundary calls Sentry.captureException with the error', async (_name, Boundary) => {
    const err = new Error('boom')
    render(<Boundary error={err} reset={() => {}} />)
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledWith(err))
  })
})
