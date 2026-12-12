// @ts-nocheck — Service worker MIND : cache hors-ligne minimal + notifications Web Push.
// Le domaine github.io est partagé avec d'autres projets : on ne touche qu'aux caches « mind-… ».
const PREFIX = 'mind-'
const scope = (path) => new URL(path, self.registration.scope).href
const manifest = self.__WB_MANIFEST || []
// sans doublons : les icônes figurent deux fois dans la liste et Cache.addAll refuse alors tout (service worker jamais installé)
const precache = [...new Set(manifest.map((e) => scope(e.url)))]
/** Fichiers de assets/ : Vite leur donne un nom à empreinte (même adresse = même contenu), réutilisables d'une version à l'autre. */
const hashed = new Set(precache.filter((u) => new URL(u).pathname.includes('/assets/')))

/** Un cache par version publiée (empreinte de la liste) : l'ancien n'accumule plus les fichiers de toutes les versions. */
const CACHE = PREFIX + (() => {
  const s = JSON.stringify(manifest)
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
})()
/** Réseau très lent (salle en sous-sol) : au-delà, l'app s'ouvre avec sa copie hors ligne. */
const NAV_TIMEOUT_MS = 4000

/** Copie la réponse d'un fichier versionné déjà présent dans un ancien cache, sinon la télécharge. */
async function fill(cache) {
  const missing = []
  for (const url of precache) {
    const old = hashed.has(url) ? await caches.match(url) : undefined
    if (old) await cache.put(url, old)
    else missing.push(url)
  }
  await cache.addAll(missing)
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(fill).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  // on garde la version précédente : une page encore ouverte sur l'ancienne version peut y charger ce qui lui manque
  e.waitUntil(caches.keys().then((keys) => {
    const old = keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE)
    return Promise.all(old.slice(0, -1).map((k) => caches.delete(k)))
  }).then(() => self.clients.claim()))
})

/** Page d'accueil de l'app depuis la copie hors ligne (version courante d'abord). */
const cachedShell = () => caches.open(CACHE).then((c) => c.match(scope('index.html'))).then((hit) => hit || caches.match(scope('index.html')))

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  // version.json dit à l'app si une mise à jour existe : toujours lu sur le serveur, jamais mis en cache
  if (url.pathname.endsWith('/version.json')) return
  if (req.mode === 'navigate') {
    // la page est toujours revalidée auprès du serveur (sinon iOS garde l'ancienne version jusqu'à 10 min) ;
    // hors ligne, serveur en panne ou réseau trop lent, on retombe sur la copie en cache
    e.respondWith(new Promise((resolve) => {
      let done = false
      const finish = (res) => { if (!done && res) { done = true; resolve(res) } }
      const fallback = (res) => cachedShell().then((hit) => { if (hit) finish(hit); else if (res) finish(res); else if (!done) { done = true; resolve(Response.error()) } })
      const timer = setTimeout(() => { cachedShell().then(finish) }, NAV_TIMEOUT_MS)
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        .then((res) => (res.redirected ? fetch(req) : res))
        .then((res) => { clearTimeout(timer); if (res.status >= 500) fallback(res); else finish(res) })
        .catch(() => { clearTimeout(timer); fallback() })
    }))
    return
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    // seulement une vraie réponse du site : une erreur (404, 503…) ne doit pas rester en cache pour toujours
    if (res.ok && res.type === 'basic') {
      const copy = res.clone()
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => { /* quota */ })
    }
    return res
  })))
})

self.addEventListener('push', (e) => {
  // un message illisible affiche quand même une notification (iOS retire l'abonnement après des envois sans notification)
  let d = { title: 'MIND', body: '' }
  try { d = { ...d, ...(e.data ? e.data.json() : {}) } } catch { d.body = e.data ? e.data.text() : '' }
  e.waitUntil(self.registration.showNotification(d.title || 'MIND', { body: d.body, icon: scope('icon-192.png'), badge: scope('icon-192.png'), data: { url: d.url || scope('./') } }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = (e.notification.data && e.notification.data.url) || scope('./')
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const c of list) if ('focus' in c) { c.navigate(url); return c.focus() }
    return self.clients.openWindow(url)
  }))
})
