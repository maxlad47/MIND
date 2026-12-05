// Mises à jour de l'app installée (PWA).
// Sur iPhone, une app de l'écran d'accueil n'est pas relancée quand on y revient : elle reprend l'ancienne page.
// On compare donc la version qui tourne à version.json (publié à chaque mise en ligne) à l'ouverture,
// à chaque retour dans l'app et toutes les 15 minutes. Si elle diffère, un bandeau propose « Mettre à jour » :
// jamais de rechargement surprise, une séance en cours n'est pas perdue.
import { useSyncExternalStore } from 'react'

export const APP_VERSION = __APP_VERSION__
export const APP_BUILT_AT = __APP_BUILT_AT__

const ENABLED = import.meta.env.PROD && typeof navigator !== 'undefined' && 'serviceWorker' in navigator
const EVERY = 15 * 60_000
const MIN_GAP = 30_000

type UpdateState = { available: boolean; applying: boolean; dismissed: boolean }
let state: UpdateState = { available: false, applying: false, dismissed: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<UpdateState>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()) }

let reg: ServiceWorkerRegistration | undefined
let lastCheck = 0
let started = false

/** Demande au serveur la version publiée. Renvoie true si une version plus récente que celle-ci existe. */
export async function checkForUpdate(): Promise<boolean> {
  if (!ENABLED) return false
  lastCheck = Date.now()
  reg?.update().catch(() => { /* hors ligne */ }) // le service worker rafraîchit aussi le cache hors ligne
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return state.available
    const { version } = (await res.json()) as { version?: unknown }
    if (typeof version === 'string' && version !== APP_VERSION && !state.available) set({ available: true, dismissed: false })
  } catch { /* hors ligne : on réessaiera au prochain retour dans l'app */ }
  return state.available
}

/** Installe la nouvelle version puis recharge l'app. */
export async function applyUpdate() {
  set({ applying: true })
  try {
    const r = reg ?? (await navigator.serviceWorker?.getRegistration())
    if (r) {
      // on laisse au nouveau service worker le temps de s'installer (pour le hors-ligne), 4 s au plus
      await Promise.race([
        (async () => {
          await r.update()
          if (r.installing || r.waiting) await new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }))
        })(),
        new Promise((ok) => setTimeout(ok, 4000)),
      ])
    }
  } catch { /* le rechargement suffit : la page est toujours relue sur le serveur */ }
  location.reload()
}

export function dismissUpdate() { set({ dismissed: true }) }

/** À appeler une fois au démarrage : enregistre le service worker et surveille les nouvelles versions. */
export function startUpdateWatch() {
  if (!ENABLED || started) return
  started = true
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then((r) => { reg = r }).catch(() => { /* navigateur sans service worker */ })
  void checkForUpdate()
  const again = () => { if (document.visibilityState === 'visible' && Date.now() - lastCheck > MIN_GAP) void checkForUpdate() }
  document.addEventListener('visibilitychange', again) // retour dans l'app (iPhone : l'app reprend sans se relancer)
  window.addEventListener('pageshow', again)
  window.addEventListener('online', again)
  setInterval(again, EVERY)
}

export function useUpdate(): UpdateState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => state, () => state)
}

/** « 5 déc. à 21:14 » */
export function versionLabel(): string {
  const d = new Date(APP_BUILT_AT)
  if (isNaN(d.getTime())) return ''
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
}
