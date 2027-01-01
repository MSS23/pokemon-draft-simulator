/**
 * Two ways to say "it is your pick" outside the page:
 * - Web Push, for a closed page or a locked phone: this device's subscription, turned on by a tap only
 *   (server side: web-push.ts, draft-push.ts; worker: public/push-sw.js).
 * - The browser Notification API, for a room that is open in the background.
 */

import { withTimeout } from '@/lib/with-timeout'

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? ''
const WORKER = '/push-sw.js'
// Its own scope: it controls no page, and an old sw.js that is still installed keeps its own registration.
const SCOPE = '/push-alerts/'

/** 'home-screen' = iPhone or iPad in a browser tab, where push works only from the Home Screen app. */
export type PushState = 'on' | 'off' | 'denied' | 'home-screen'

const isPushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && 'locks' in navigator

const needsHomeScreen = () =>
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) &&
  (navigator as Navigator & { standalone?: boolean }).standalone !== true

/** One change at a time, across tabs too: an account switch must not meet a registration half way. */
const inOrder = async (job: () => Promise<void>): Promise<void> => { await navigator.locks.request('draft-push', job) }

// The account this device's alerts are for, so that a page load by anyone else ends them.
const ACCOUNT = 'draft:push-account'

/** Our registration only: getRegistration() falls back to a worker with a wider scope. */
async function pushRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  const found = await navigator.serviceWorker.getRegistration(SCOPE)
  return found?.scope.endsWith(SCOPE) ? found : undefined
}

async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register(WORKER, { scope: SCOPE })
  const worker = registration.installing ?? registration.waiting
  // `serviceWorker.ready` is for the worker that controls this page; this one controls none.
  if (!registration.active && worker) {
    await withTimeout(new Promise<void>((resolve, reject) => {
      const check = () => {
        if (worker.state === 'activated') resolve()
        if (worker.state === 'redundant') reject(new Error('The alert worker did not install'))
      }
      worker.addEventListener('statechange', check)
      check()
    }), 10_000)
  }
  return registration
}

const keyBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const sameKey = (used: ArrayBuffer | null | undefined) =>
  !used || String(new Uint8Array(used)) === String(keyBytes(VAPID_PUBLIC_KEY))

const callServer = (method: 'POST' | 'DELETE', body: object) => fetch('/api/push/subscribe', {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
  keepalive: true, // signing out may leave the page
  signal: AbortSignal.timeout(8000),
})

/** This device's alerts work for this account right now, whatever another tab did since. */
const deviceIsOn = async (userId: string) => localStorage.getItem(ACCOUNT) === userId && Notification.permission === 'granted' &&
  !!await (await pushRegistration())?.pushManager.getSubscription()

// The account this page saw the server and the device ready for.
let onFor: string | null = null
/** True only when push is known to tell the viewer about a new turn, so the page's own reminder would be a second one. */
export const isPushOn = async (): Promise<boolean> => {
  try { return !!onFor && await deviceIsOn(onFor) } catch { return false }
}

/** null = offer nothing: the server cannot send, or this browser cannot receive. */
export async function getPushState(userId: string): Promise<PushState | null> {
  onFor = null
  if (!VAPID_PUBLIC_KEY) return null
  try {
    const answer = await fetch('/api/push/subscribe', { cache: 'no-store' })
    if (!answer.ok || (await answer.json()).enabled !== true) return null
    if (!isPushSupported()) return needsHomeScreen() ? 'home-screen' : null
    if (Notification.permission === 'denied') return 'denied'
    if (!await deviceIsOn(userId)) return 'off'
    onFor = userId
    return 'on'
  } catch {
    return null
  }
}

/**
 * Registers this device for this account. Never asks for the permission: the caller does, from a tap.
 * `refresh` renews a device that is already on (addresses and keys can change) and turns nothing on.
 */
export const turnOnPush = (userId: string, { refresh = false } = {}) => inOrder(async () => {
  const owner = localStorage.getItem(ACCOUNT)
  if (refresh && owner !== userId) return
  if (Notification.permission !== 'granted') throw new Error('Notifications are not allowed')
  const registration = await activeRegistration()
  try {
    let subscription = await registration.pushManager.getSubscription()
    // Never take over another account's address: alerts for that account may still be on their way to it.
    if (subscription && (owner !== userId || !sameKey(subscription.options?.applicationServerKey))) {
      await subscription.unsubscribe()
      subscription = null
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) })
    const { endpoint, keys } = subscription.toJSON()
    const saved = await callServer('POST', { endpoint, p256dh: keys?.p256dh, auth: keys?.auth })
    if (!saved.ok) throw new Error(`Saving the device failed (${saved.status})`)
    localStorage.setItem(ACCOUNT, userId)
  } catch (err) {
    if (!refresh) await end(registration)
    throw err
  }
})

async function end(registration: ServiceWorkerRegistration): Promise<void> {
  onFor = null
  localStorage.removeItem(ACCOUNT) // first: if the rest fails, the next page load tries again
  for (const shown of await registration.getNotifications()) shown.close()
  const subscription = await registration.pushManager.getSubscription()
  if (!subscription) return
  const { endpoint, keys } = subscription.toJSON()
  await subscription.unsubscribe() // this alone ends the alerts
  // Works signed out too. If it fails, the server drops the dead address when it next sends to it.
  await callServer('DELETE', { endpoint, auth: keys?.auth }).catch(() => {})
}

/**
 * Turns this device's alerts off unless they are for `keepFor`. Called on every session change and page load
 * (AuthContext), so a session that ended while the app was closed, or a step that failed, is caught on the next visit.
 */
export async function turnOffPush(keepFor?: string | null): Promise<void> {
  if (!isPushSupported() || !await pushRegistration()) return
  await inOrder(async () => {
    const registration = await pushRegistration()
    if (registration && !(keepFor && localStorage.getItem(ACCOUNT) === keepFor)) await end(registration)
  })
}

// ---------------------------------------------------------------------------
// Browser Notification API helpers (no push server required)
export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported'

/**
 * Check if notifications are supported and get current permission state.
 * Lighter-weight than `getPushPermissionStatus` (does not require Service Worker).
 */
export function getNotificationPermission(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported'
  }
  return Notification.permission as NotificationPermissionState
}

/**
 * Request notification permission from the user (browser Notification API).
 */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported'
  }

  if (Notification.permission === 'granted') return 'granted'
  if (Notification.permission === 'denied') return 'denied'

  try { return await Notification.requestPermission() } catch { return 'unsupported' }
}

export function remainingLabel(seconds: number) {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor(seconds / 60) % 60
  const s = seconds % 60
  return [h && h + 'h', m && m + 'm', s && s + 's'].filter(Boolean).join(' ')
}

// Mobile browsers commonly reject the Notification constructor. Use the
// active worker when available, without waiting for a future registration.
export function showTurnReminder(room: string, title: string, body: string, seconds: number) {
  let closed = false
  let desktop: Notification | undefined
  let worker: ServiceWorkerRegistration | undefined
  const tag = 'draft-turn-' + room
  const token = Date.now() + '-' + Math.random()
  const options = { body, icon: '/icons/icon-192x192.png', tag, data: { token, url: '/draft/' + room } }
  const expires = Date.now() + Math.min(seconds || 15, 15) * 1000
  const allowed = () => !closed && Date.now() < expires && !document.hasFocus() &&
    navigator.onLine !== false && getNotificationPermission() === 'granted'
  const clearWorker = () => {
    void worker?.getNotifications?.({ tag }).then(items => {
      items.forEach(item => { if (item.data?.token === token) item.close() })
    }).catch(() => {})
  }
  const close = () => {
    closed = true
    desktop?.close()
    clearWorker()
  }
  const send = async () => {
    if (!allowed()) return
    try {
      worker = await navigator.serviceWorker?.getRegistration()
      if (!allowed()) return
      if (worker?.active && worker.showNotification) {
        await worker.showNotification(title, options)
        if (closed) clearWorker()
        return
      }
    } catch { /* try desktop support */ }
    if (!allowed()) return
    try {
      desktop = new Notification(title, options)
      desktop.onclick = () => { window.focus(); close() }
    } catch { /* permission or browser unavailable */ }
  }
  void send()
  const timeout = setTimeout(close, Math.max(0, expires - Date.now()))
  window.addEventListener('focus', close, { once: true })
  return () => {
    clearTimeout(timeout)
    window.removeEventListener('focus', close)
    if (!closed) close()
  }
}

/**
 * Send a generic draft notification.
 */
export function notifyDraftEvent(title: string, body: string): void {
  if (getNotificationPermission() !== 'granted') return
  if (document.hasFocus()) return

  try {
    const notification = new Notification(title, {
      body,
      icon: '/icons/icon-192x192.png',
      tag: 'draft-event',
    })

    notification.onclick = () => {
      window.focus()
      notification.close()
    }

    setTimeout(() => notification.close(), 8000)
  } catch {
    // Silently fail
  }
}
