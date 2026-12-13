import { useSyncExternalStore } from 'react'

/**
 * Thème de l'interface (choix manuel dans Profil, propre à l'appareil, localStorage) :
 *  - Thème 1 « Vermillon » : encre Midnight #080F1B, noir #000000, orange Vermilion #FF4C2B (#C13419 pour le texte en clair) —
 *    mêmes formes et même typographie que le Thème 2, pochettes noires traversées de plis orange.
 *  - Thème 2 « Kinetic bleu » : bleu Sky #0593C6, blanc #FCFFFF, rose Hot Pink #D83995 — titres très gras serrés, traînées roses.
 * Thème 1 par défaut. Il ne dépend jamais des réponses du formulaire.
 * Anciennes valeurs enregistrées : « masculin » → Thème 1, « feminin » → Thème 2.
 */
export type Look = 't1' | 't2'

const KEY = 'mind.look'
let current: Look = (() => {
  try { const v = localStorage.getItem(KEY); return v === 't2' || v === 'feminin' ? 't2' : 't1' } catch { return 't1' }
})()
const listeners = new Set<() => void>()

function apply() {
  document.documentElement.dataset.look = current
  syncHomeScreen()
}

/**
 * Écran d'accueil iPhone : l'icône et l'écran de démarrage suivent le thème (index.html pointe sur ceux du Thème 1,
 * les fichiers du Thème 2 sont apple-touch-icon-t2.png et splash/t2/, générés par scripts/icons.mjs et splash.mjs).
 * iOS les lit au moment de « Ajouter à l'écran d'accueil » : après un changement de thème, retirer l'app et la rajouter.
 */
function syncHomeScreen() {
  const t2 = current === 't2'
  document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', t2 ? './apple-touch-icon-t2.png' : './apple-touch-icon.png')
  document.querySelectorAll('link[rel="apple-touch-startup-image"]').forEach((l) => {
    const file = (l.getAttribute('href') ?? '').split('/').pop()
    if (file) l.setAttribute('href', `./splash/${t2 ? 't2/' : ''}${file}`)
  })
}

export function getLook(): Look { return current }
export function setLook(l: Look) {
  current = l
  try { localStorage.setItem(KEY, l) } catch { /* ok */ }
  apply(); listeners.forEach((fn) => fn())
}
export function useLook(): Look {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, getLook)
}
apply()
