import { whenIdle } from '@/lib/when-idle'

type SentryClient = typeof import('@/lib/sentry-client')
type Hint = Parameters<SentryClient['captureException']>[1]

const enabled = () => typeof window !== 'undefined' && !!process.env.NEXT_PUBLIC_SENTRY_DSN &&
  ['draftpokemon.com', 'www.draftpokemon.com'].includes(window.location.hostname)

let client: SentryClient | null = null
let loading: Promise<SentryClient> | null = null

const unhandled = (type: string): Hint => ({ mechanism: { handled: false, type: `auto.browser.global_handlers.${type}` } })
const onError = (event: ErrorEvent) => reportError(event.error ?? event.message, unhandled('onerror'))
const onRejection = (event: PromiseRejectionEvent) => {
  // Anything else is in `ignoreErrors` ("Non-Error promise rejection").
  if (event.reason instanceof Error) reportError(event.reason, unhandled('onunhandledrejection'))
}

const load = () => loading ??= import('@/lib/sentry-client').then(loaded => {
  // Sentry's own handlers listen from here.
  window.removeEventListener('error', onError)
  window.removeEventListener('unhandledrejection', onRejection)
  return client = loaded
}).catch(error => {
  loading = null // offline or an old tab after a deploy: the next error tries again
  throw error
})

/** Sends an error to Sentry, loading it first when needed. */
export function reportError(error: unknown, hint?: Hint): void {
  if (enabled()) load().then(sentry => sentry.captureException(error, hint)).catch(() => {})
}

/** Catches what goes wrong from the first script on, and brings in Sentry itself when the page is idle. */
export function watchErrors(): void {
  if (!enabled()) return
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
  whenIdle(() => { load().catch(() => {}) })
}

export const reportNavigation: SentryClient['captureRouterTransitionStart'] = (...args) => client?.captureRouterTransitionStart(...args)
