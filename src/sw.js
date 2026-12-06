import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'
import { clientsClaim } from 'workbox-core'

self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)
// cache-bust: admin-nav-owner

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data?.text() }
  }

  event.waitUntil(
    self.registration.showNotification(data.title || 'Agenda Manicure', {
      body: data.body || 'Você tem um aviso na agenda.',
      icon: '/carla-icon.svg',
      badge: '/carla-icon.svg',
      data: { url: data.url || '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          // App já aberto: leva para a tela do aviso, não só dá foco.
          const go = 'navigate' in client ? client.navigate(url).catch(() => client) : Promise.resolve(client)
          return go.then((c) => (c || client).focus())
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
