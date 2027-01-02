import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserOptions, ErrorEvent as SentryEvent } from '@sentry/browser'

// Sentry is not in the first download, so what goes wrong before it has loaded must still reach it.
// This is the real browser SDK with our settings; only the network is replaced.
const sentry = vi.hoisted(() => ({ offline: false, inits: 0, sent: [] as SentryEvent[], navigated: vi.fn() }))
vi.mock('@sentry/nextjs', async () => {
  const sdk = await vi.importActual<typeof import('@sentry/browser')>('@sentry/browser')
  return {
    captureException: sdk.captureException,
    captureRouterTransitionStart: sentry.navigated,
    init: (options: BrowserOptions) => {
      if (sentry.offline) throw new Error('Loading chunk failed')
      sentry.inits++
      return sdk.init({ ...options, transport: () => ({
        flush: async () => true,
        send: async envelope => {
          for (const [header, item] of envelope[1]) if (header.type === 'event') sentry.sent.push(item as SentryEvent)
          return {}
        },
      }) })
    },
  }
})

const original = window.location
const onHost = (hostname: string) =>
  Object.defineProperty(window, 'location', { value: { ...original, hostname }, writable: true, configurable: true })
const fail = (error: unknown) => window.dispatchEvent(new ErrorEvent('error', { error, message: String(error) }))
const reject = (reason: unknown) => window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }))
const settle = async () => { await vi.dynamicImportSettled(); await vi.advanceTimersByTimeAsync(0) }
const exceptions = () => sentry.sent.map(event => event.exception!.values![0])
const values = () => exceptions().map(exception => exception.value)

describe('report-error', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetModules()
    Object.assign(sentry, { offline: false, inits: 0, sent: [] })
    sentry.navigated.mockClear()
    delete (globalThis as { __SENTRY__?: unknown }).__SENTRY__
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
    expect(sentry.inits).toBe(0)

    await vi.runAllTimersAsync()
    await settle()
    expect(sentry.inits).toBe(1)
    reportNavigation('/later', 'push')
    expect(sentry.navigated.mock.calls).toEqual([['/later', 'push']])
    fail(new Error('late')) // our listener is gone; the browser calls Sentry's `window.onerror`
    await settle()
    expect(values().filter(value => value === 'late').length).toBeLessThanOrEqual(1)
  })

  it('reports what went wrong before it loaded as Sentry itself would, without waiting for idle', async () => {
    const { watchErrors } = await import('@/lib/report-error')
    watchErrors()
    fail(new Error('boom'))
    reject(new Error('rejected'))
    reject({ code: '42501', message: 'permission denied', details: { password: 'hunter2' } }) // what Supabase gives
    await settle()
    expect(exceptions().map(({ type, value, mechanism }) => [type, value, mechanism?.handled])).toEqual([
      ['Error', 'boom', false],
      ['Error', 'rejected', false],
      ['UnhandledRejection', 'Object captured as promise rejection with keys: code, details, message', false],
    ])
    expect(JSON.stringify(sentry.sent)).not.toContain('hunter2')
  })

  it('still leaves out what `ignoreErrors` names', async () => {
    const { watchErrors } = await import('@/lib/report-error')
    watchErrors()
    reject('not an error')
    reject(undefined)
    fail(new Error('Failed to fetch'))
    await settle()
    expect(sentry.inits).toBe(1)
    expect(sentry.sent).toEqual([])
  })

  it('keeps errors while Sentry cannot load and sends each once when it can', async () => {
    sentry.offline = true
    const { reportError, watchErrors } = await import('@/lib/report-error')
    watchErrors()
    fail(new Error('first'))
    await settle()
    reportError(new Error('from a boundary'))
    await settle()
    expect(sentry.sent).toEqual([])

    sentry.offline = false
    vi.resetModules()
    window.dispatchEvent(new Event('online'))
    await settle()
    expect(values()).toEqual(['first', 'from a boundary'])
    window.dispatchEvent(new Event('online'))
    await settle()
    expect(sentry.sent).toHaveLength(2)
  })

  it('keeps only the first 20', async () => {
    const { reportError } = await import('@/lib/report-error')
    for (let i = 1; i <= 30; i++) reportError(new Error(`e${i}`))
    await settle()
    expect(values()).toEqual(Array.from({ length: 20 }, (_, i) => `e${i + 1}`))
  })

  it.each([['localhost', 'https://key@sentry.test/1'], ['draftpokemon.com', '']])('stays off on %s with DSN "%s"', async (host, dsn) => {
    onHost(host)
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', dsn)
    const { reportError, watchErrors } = await import('@/lib/report-error')
    watchErrors()
    reportError(new Error('boom'))
    fail(new Error('boom'))
    await vi.runAllTimersAsync()
    await settle()
    expect(sentry.inits).toBe(0)
    expect(sentry.sent).toEqual([])
  })
})
