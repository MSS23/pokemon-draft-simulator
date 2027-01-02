import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Which identity does a database request carry? A signed-in person must never read as a visitor.
const ANON = 'anon-key'
const win = window as unknown as { Clerk?: Record<string, unknown> }
const NAMES = ['__client_uat', '__client_uat_abc12345', '__session', '__session_abc12345']
const cookie = (name: string, value: string) => { document.cookie = `${name}=${value}; path=/` }
const session = { getToken: async () => 'clerk-token' }
/** clerk-js as the page finds it: first the script, later the answer to who is signed in. */
const script = () => {
  const handlers: (() => void)[] = []
  const clerk: Record<string, unknown> = { loaded: false, on: (_: string, handler: () => void) => handlers.push(handler) }
  win.Clerk = clerk
  return (who: object | null) => { Object.assign(clerk, { loaded: true, session: who }); handlers.forEach((h) => h()) }
}

let lib: typeof import('@/lib/clerk-supabase-token')
let sent: string[]
let call: (method?: string, url?: string) => Promise<Response>
beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'pk_live_x')
  sent = []
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => { sent.push(new Headers(init.headers).get('Authorization')!); return new Response('[]') })
  lib = await import('@/lib/clerk-supabase-token')
  // As fetchWithAuth of supabase-js does it: a token first, then the request.
  call = async (method = 'GET', url = 'http://db/rest/v1/drafts') => {
    const token = (await lib.getRequestToken()) ?? ANON
    return lib.fetchWithRealToken(ANON)(url, { method, headers: { Authorization: `Bearer ${token}` } })
  }
})
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs()
  delete win.Clerk
  sessionStorage.clear()
  history.replaceState(null, '', '/')
  for (const name of NAMES) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
})
const waits = async (method?: string, url?: string) => {
  const before = sent.length
  const done = call(method, url)
  await vi.advanceTimersByTimeAsync(1000)
  expect(sent).toHaveLength(before)
  return done
}

describe('before clerk-js has loaded', () => {
  it('a visitor who is signed out reads at once', async () => {
    cookie('__client_uat', '0'); cookie('__client_uat_abc12345', '0')
    await call()
    expect(sent).toEqual([`Bearer ${ANON}`])
  })

  it.each([
    ['no cookie', {}],
    ['a signed-in cookie', { __client_uat: '1700000000' }],
    ['an expired session: the time stays, the session cookie is gone', { __client_uat: '1700000000', __client_uat_abc12345: '1700000000' }],
    ['the plain cookie of another Clerk application', { __client_uat: '0', __client_uat_abc12345: '1700000000' }],
    ['a session cookie beside a zero', { __client_uat: '0', __session_abc12345: 'jwt' }],
    ['an unreadable value', { __client_uat: 'x' }],
  ])('waits with %s, then reads as the person', async (_, cookies) => {
    Object.entries(cookies).forEach(([name, value]) => cookie(name, value))
    const loaded = script()
    const done = waits()
    await vi.advanceTimersByTimeAsync(1000)
    loaded(session)
    await done
    expect(sent).toEqual(['Bearer clerk-token'])
  })

  it('waits on a return from Clerk and on a development instance', async () => {
    cookie('__client_uat', '0')
    expect(lib.cookieSaysSignedOut('__client_uat=0', '', 'pk_live_x')).toBe(true)
    expect(lib.cookieSaysSignedOut('__client_uat=0', '?__clerk_handshake=x', 'pk_live_x')).toBe(false)
    expect(lib.cookieSaysSignedOut('__client_uat=0', '', 'pk_test_x')).toBe(false)
  })

  it.each([['POST'], ['PATCH'], ['DELETE'], ['GET', 'http://db/rest/v1/rpc/test']])('%s waits for the real token even with the signed-out cookie', async (method, url?: string) => {
    cookie('__client_uat', '0')
    const loaded = script()
    const done = waits(method, url)
    await vi.advanceTimersByTimeAsync(1000)
    loaded(session)
    await done
    expect(sent).toEqual(['Bearer clerk-token'])
  })

  it('Realtime waits with the signed-out cookie', async () => {
    cookie('__client_uat', '0')
    const loaded = script()
    const token = vi.fn()
    void lib.getClerkSupabaseToken().then(token)
    await vi.advanceTimersByTimeAsync(1000)
    expect(token).not.toHaveBeenCalled()
    loaded(session)
    await vi.advanceTimersByTimeAsync(0) // no poll interval left to wait for
    expect(token).toHaveBeenCalledWith('clerk-token')
  })

  it('a sign-in in another tab counts from the next read', async () => {
    cookie('__client_uat', '0')
    await call()
    cookie('__client_uat', '1700000000')
    const loaded = script()
    const done = waits()
    await vi.advanceTimersByTimeAsync(1000)
    loaded(session)
    await done
    expect(sent).toEqual([`Bearer ${ANON}`, 'Bearer clerk-token'])
  })

  it('a blocked Clerk holds reads for 5 seconds once, not for ever', async () => {
    const done = call()
    await vi.advanceTimersByTimeAsync(5100)
    await done
    await call()
    expect(sent).toEqual([`Bearer ${ANON}`, `Bearer ${ANON}`])
  })
})

describe('once clerk-js has loaded', () => {
  it('Clerk decides, not the cookie: sign-in and sign-out without a reload', async () => {
    cookie('__client_uat', '0')
    script()(session)
    await call()
    win.Clerk!.session = null
    await call()
    expect(sent).toEqual(['Bearer clerk-token', `Bearer ${ANON}`])
  })

  it('a session after signed-out reads loads the page again, once, and the cookie is not believed again', async () => {
    cookie('__client_uat', '0')
    await call()
    const reload = vi.fn()
    lib.checkSignedOutReads(true, reload)
    lib.checkSignedOutReads(true, reload)
    expect(reload).toHaveBeenCalledTimes(1)
    const loaded = script()
    const done = waits()
    await vi.advanceTimersByTimeAsync(1000)
    loaded(session)
    await done
    expect(sent.at(-1)).toBe('Bearer clerk-token')
  })

  it('no reload for a visitor who signs in later, nor for somebody who waited', async () => {
    const reload = vi.fn()
    cookie('__client_uat', '0')
    await call()
    lib.checkSignedOutReads(false, reload)
    lib.checkSignedOutReads(true, reload)
    expect(reload).not.toHaveBeenCalled()
  })
})
