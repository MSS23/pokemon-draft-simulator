import type { Page } from '@playwright/test'

/** Only this server and image downloads (Pokemon sprites); nothing else leaves the machine. */
export const blockRemote = (page: Page, baseURL: string | undefined) =>
  page.route(
    (url) => url.origin !== baseURL,
    (route) => {
      const request = route.request()
      return request.resourceType() === 'image' && request.method() === 'GET' ? route.continue() : route.abort()
    }
  )

export const SIGNED_IN_USER = 'user_gate'

/** A stand-in for clerk-js, which is blocked here: enough for the header to know who is signed in. */
export const stubClerk = (page: Page, username: string | null) => page.addInitScript(([name, id]) => {
  const user = name && { id, username: name, imageUrl: '', hasImage: false, primaryEmailAddress: null, organizationMemberships: [] }
  const session = user && { id: 'sess_gate', status: 'active', user, getToken: async () => null, lastActiveToken: null, checkAuthorization: () => false }
  const client = { sessions: session ? [session] : [], signedInSessions: session ? [session] : [], signIn: {}, signUp: {} }
  const state = { client, session, user, organization: null }
  Object.assign(window, {
    __internal_ClerkUICtor: class {},
    Clerk: new Proxy({
      ...state, __internal_lastEmittedResources: state, telemetry: undefined, loaded: true, status: 'ready', isSignedIn: !!user, load: async () => {},
      addListener: (listener: (s: typeof state) => void) => { listener(state); return () => {} },
      on: (_event: string, handler: (status: string) => void, options?: { notify?: boolean }) => { if (options?.notify) handler('ready') },
      mountUserButton: (node: HTMLElement) => { node.innerHTML = '<button type="button" aria-label="Open user menu" style="width:32px;height:32px;border-radius:50%;background:#ddd"></button>' },
    } as Record<string, unknown>, { get: (target, key) => key in target || typeof key === 'symbol' || key === 'then' ? target[key as string] : () => {} }),
  })
}, [username, SIGNED_IN_USER] as const)
