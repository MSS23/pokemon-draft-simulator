import { whenIdle } from '@/lib/when-idle'

type SentryClient = typeof import('@/lib/sentry-client')

const enabled = () => typeof window !== 'undefined' && !!process.env.NEXT_PUBLIC_SENTRY_DSN &&
  ['draftpokemon.com', 'www.draftpokemon.com'].includes(window.location.hostname)

let client: SentryClient | null = null
let loading: Promise<void> | null = null
/** What went wrong while Sentry was not there yet, in memory only. The first errors say the most, so later ones are dropped. */
const waiting: ((sentry: SentryClient) => void)[] = []
const MAX_WAITING = 20

function load(): void {
  loading ??= import('@/lib/sentry-client').then(loaded => {
    // Sentry's own handlers listen from here.
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
    client = loaded
    for (const send of waiting.splice(0)) {
      try { send(loaded) } catch { /* an older window.onerror failed: the rest still goes out */ }
    }
  }).catch(() => {
    loading = null // offline, or an old tab after a deploy: the next error, page or connection tries again
  })
}

function report(send: (sentry: SentryClient) => void): void {
  if (client) return send(client)
  if (waiting.length < MAX_WAITING) waiting.push(send)
  load()
}

const retry = () => { if (waiting.length) load() }

// Sentry's handlers are `window.onerror` and `window.onunhandledrejection`. Handing them the event later gives the same
// report, with the same things ignored, as if Sentry had been there.
const onError = (e: ErrorEvent) => report(() => { window.onerror?.(e.message, e.filename, e.lineno, e.colno, e.error) })
const onRejection = (e: PromiseRejectionEvent) => report(() => { window.onunhandledrejection?.(e) })

/** Sends an error to Sentry, loading it first when needed. */
export function reportError(error: unknown): void {
  if (enabled()) report(sentry => { sentry.captureException(error) })
}

/** Catches what goes wrong from the first script on, and brings in Sentry itself when the page is idle. */
export function watchErrors(): void {
  if (!enabled()) return
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
  window.addEventListener('online', retry)
  whenIdle(load)
}

export const reportNavigation: SentryClient['captureRouterTransitionStart'] = (...args) => {
  if (client) client.captureRouterTransitionStart(...args)
  else retry()
}
