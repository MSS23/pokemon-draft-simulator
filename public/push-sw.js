/* Pick alerts for a closed page or a locked phone, and nothing else: no fetch handler and no page cache, so it
 * can never serve an old page. Registered by src/lib/push-notifications.ts under its own scope, apart from sw.js. */

// Room codes work in either case.
const pathOf = (url) => new URL(url, self.location.origin).pathname.toLowerCase()

self.addEventListener('install', () => self.skipWaiting())

// Every push must show something (userVisibleOnly): Safari ends the subscription otherwise.
self.addEventListener('push', (event) => {
  let alert = { title: 'DraftPokemon', body: 'Open the app to see your drafts.', url: '/', tag: 'draft' }
  try { alert = event.data.json() } catch { /* the text above */ }
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // The open room in front of the viewer says it already.
    const quiet = pages.some((page) => page.focused && pathOf(page.url) === pathOf(alert.url))
    await self.registration.showNotification(alert.title, {
      body: alert.body,
      tag: alert.tag,
      renotify: !quiet,
      silent: quiet,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: alert.url },
    })
  })())
})

self.addEventListener('notificationclick', (event) => {
  const { url } = event.notification.data
  event.notification.close()
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const open = pages.find((page) => pathOf(page.url) === pathOf(url))
    return open ? open.focus() : self.clients.openWindow(url)
  })())
})
