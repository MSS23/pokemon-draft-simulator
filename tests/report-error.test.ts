import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Sentry is not in the first download, so what goes wrong before it has loaded must still reach it.
const sentry = vi.hoisted(() => ({ init: vi.fn(), captureException: vi.fn(), captureRouterTransitionStart: vi.fn() }))
vi.mock('@sentry/nextjs', () => sentry)

const original = window.location
const onHost = (hostname: string) =>
  Object.defineProperty(window, 'location', { value: { ...original, hostname }, writable: true, configurable: true })
const rejection = (reason: unknown) => Object.assign(new Event('unhandledrejection'), { reason })

describe('report-error', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetModules()
    vi.clearAllMocks()
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://key@sentry.test/1')
    onHost('draftpokemon.com')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    onHost(original.hostname)
  })

  it('loads Sentry when the page is idle and leaves later errors to it', async () => {
    const { watchErrors, reportNavigation } = await import('@/lib/report-error')
    watchErrors()
    reportNavigation('/early', 'push')
    expect(sentry.init).not.toHaveBeenCalled()

    await vi.runAllTimersAsync()
    await vi.dynamicImportSettled()
    expect(sentry.init).toHaveBeenCalledTimes(1)
    reportNavigation('/later', 'push')
    expect(sentry.captureRouterTransitionStart.mock.calls).toEqual([['/later', 'push']])
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('late') }))
    await vi.dynamicImportSettled()
    expect(sentry.captureException).not.toHaveBeenCalled()
  })

  it('reports an error and a rejection from before it loaded, as unhandled, without waiting for idle', async () => {
    const { watchErrors } = await import('@/lib/report-error')
    watchErrors()
    const boom = new Error('boom')
    const rejected = new Error('rejected')
    window.dispatchEvent(new ErrorEvent('error', { error: boom }))
    window.dispatchEvent(rejection(rejected))
    window.dispatchEvent(rejection('not an error'))
    await vi.dynamicImportSettled()
    expect(sentry.captureException.mock.calls.map(([error, hint]) => [error, hint.mechanism.handled])).toEqual([[boom, false], [rejected, false]])
    await vi.runAllTimersAsync()
  })

  it.each([['localhost', 'https://key@sentry.test/1'], ['draftpokemon.com', '']])('stays off on %s with DSN "%s"', async (host, dsn) => {
    onHost(host)
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', dsn)
    const { reportError, watchErrors } = await import('@/lib/report-error')
    watchErrors()
    reportError(new Error('boom'))
    await vi.runAllTimersAsync()
    await vi.dynamicImportSettled()
    expect(sentry.init).not.toHaveBeenCalled()
    expect(sentry.captureException).not.toHaveBeenCalled()
  })
})
