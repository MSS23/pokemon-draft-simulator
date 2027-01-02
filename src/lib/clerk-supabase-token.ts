import { CLERK_SUPABASE_JWT_TEMPLATE } from './clerk-supabase-template'
import { createLogger } from '@/lib/logger'

const log = createLogger('Supabase')

/**
 * Bridge Clerk → Supabase: when a user is signed into Clerk, every Supabase
 * request carries a Clerk token. Supabase must have Clerk enabled as a
 * third-party auth provider so PostgREST can validate it.
 *
 * The callbacks never throw: without a session (SSR, signed-out visitor, Clerk
 * blocked) they return null and Supabase falls back to the anon key.
 */
type ClerkLike = {
  loaded?: boolean
  on?: (event: 'status', handler: () => void) => void
  session?: { getToken: (opts?: { template?: string }) => Promise<string | null> } | null
}
const clerk = () => (window as unknown as { Clerk?: ClerkLike }).Clerk

const POLL_MS = 50
const GIVE_UP_MS = 5000
let waiting: Promise<void> | null = null

/**
 * Clerk JS boots after first paint. Without this wait the page's first
 * PostgREST calls go out with the anon key, a private draft returns no rows
 * and the UI latches "Draft room not found" even though the user is signed in.
 * One wait for the whole page: after 5 s everything goes on without Clerk.
 */
const clerkLoaded = () => (waiting ??= new Promise<void>((resolve) => {
  let left = GIVE_UP_MS / POLL_MS
  let listening = false
  const check = () => {
    if (clerk()?.loaded || left-- <= 0) return resolve()
    // The poll only has to find the script; Clerk itself says when it is ready.
    if (!listening && clerk()?.on) {
      listening = true
      clerk()!.on!('status', () => { if (clerk()?.loaded) resolve() })
    }
    setTimeout(check, POLL_MS)
  }
  check()
}))

let bridgeWarned = false

export async function getClerkSupabaseToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null
  if (!clerk()?.loaded) await clerkLoaded()
  const session = clerk()?.session
  if (!session) return null
  try {
    // The plain session token has no `role` claim, so PostgREST would run every
    // request as `anon`. The template adds `role: authenticated`; Clerk caches
    // template tokens like session tokens, so this is not an extra round-trip
    // per PostgREST call.
    return await session.getToken({ template: CLERK_SUPABASE_JWT_TEMPLATE })
  } catch (error) {
    // A signed-in user whose token mint failed is silently running as anon.
    // Tell them once per page load; a null token (no session) is not an error.
    if (!bridgeWarned) {
      bridgeWarned = true
      log.error('Clerk to Supabase token mint failed; requests fall back to anon', error)
      void import('sonner').then(({ toast }) => toast.error('Session sync failed, please refresh')).catch(() => {})
    }
    return null
  }
}

/** Set for the rest of the tab once Clerk contradicted its cookie. */
const DISTRUST_KEY = 'clerk:cookie-was-wrong'
let trustedCookie = false

/**
 * Before Clerk has loaded: does its cookie say that nobody is signed in?
 *
 * On a production instance only Clerk's server writes `__client_uat`, in the
 * same response that starts or ends a session: a time while there is a session,
 * `0` without one. It comes plain and with a suffix per Clerk application.
 * Everything else is doubt, and doubt waits for Clerk: no cookie (first visit,
 * or deleted while the session at Clerk lives on), two that differ, a session
 * cookie beside it, a return from Clerk in the address, or a development
 * instance, where clerk-js writes the cookie itself, later than the session.
 */
export function cookieSaysSignedOut(cookies: string, search: string, publishableKey: string): boolean {
  if (!publishableKey.startsWith('pk_live_') || search.includes('__clerk_')) return false
  const pairs = cookies.split(/;\s*/).map((pair) => pair.split('='))
  const stamps = pairs.filter(([name]) => /^__client_uat(_|$)/.test(name))
  return stamps.length > 0 &&
    stamps.every(([, value]) => value === '0') &&
    !pairs.some(([name]) => /^__session(_|$)/.test(name))
}

function nobodySignedIn(): boolean {
  if (typeof window === 'undefined' || clerk()?.loaded) return false
  try {
    if (sessionStorage.getItem(DISTRUST_KEY)) return false
    return cookieSaysSignedOut(document.cookie, location.search, (process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '').trim())
  } catch {
    return false // no storage or cookies to ask
  }
}

/** The token for a request: signed-out visitors do not wait for clerk-js. Writes are checked again in `fetchWithRealToken`. */
export async function getRequestToken(): Promise<string | null> {
  if (!nobodySignedIn()) return getClerkSupabaseToken()
  trustedCookie = true
  return null
}

/**
 * supabase-js asks for a token without saying what for. Everything but a plain
 * read (RPC calls too) that came out with the anon key waits for Clerk here.
 */
export const fetchWithRealToken = (anonKey: string): typeof fetch => async (input, init) => {
  const headers = new Headers(init?.headers)
  const url = input instanceof Request ? input.url : String(input)
  const reads = /^(GET|HEAD)$/i.test(init?.method ?? 'GET') && !url.includes('/rest/v1/rpc/')
  if (reads || headers.get('Authorization') !== `Bearer ${anonKey}`) return fetch(input, init)
  const token = await getClerkSupabaseToken()
  if (!token) return fetch(input, init)
  headers.set('Authorization', `Bearer ${token}`)
  return fetch(input, { ...init, headers })
}

/**
 * Called when Clerk has loaded. Somebody is signed in although this page
 * already read as a visitor (they signed in from another tab a moment ago, or
 * the cookie was wrong): load it again, once, and wait for Clerk from now on.
 */
export function checkSignedOutReads(signedIn: boolean, reload: () => void = () => location.reload()): void {
  const wrong = trustedCookie && signedIn
  trustedCookie = false
  if (!wrong) return
  try { sessionStorage.setItem(DISTRUST_KEY, '1') } catch { return } // without the mark it could reload for ever
  reload()
}
