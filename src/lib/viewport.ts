/**
 * Hauteur réelle de l'écran pour l'app installée sur iPhone (--app-h).
 *
 * Bug iOS (26 surtout) en mode écran d'accueil : après le clavier, une page courte ou un retour d'arrière-plan,
 * Safari calcule une fenêtre plus courte que l'écran. Tout ce qui est calé sur `bottom: 0` remonte alors
 * (barre d'onglets au milieu de l'écran, contenu visible en dessous). Le haut de la fenêtre, lui, reste juste.
 *
 * On mesure donc la vraie hauteur avec screen (fixe, jamais faussé) et les éléments du bas se calent dessus
 * via fromBottom() : `bottom: calc(100% - var(--app-h))` vaut 0 quand tout va bien, et redescend
 * l'élément d'autant que la fenêtre est trop courte quand le bug frappe. Hors app installée iOS, rien n'est
 * posé et fromBottom() revient à un `bottom` normal.
 */
function isIOSStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean }
  if (nav.standalone !== true) return false
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

function realHeight(): number | null {
  const w = window.innerWidth
  const { width: sw, height: sh } = window.screen
  // L'app occupe tout l'écran (pas d'iPad en écran partagé) : la largeur dit l'orientation, sans passer par innerHeight.
  if (Math.abs(w - sw) <= 1) return sh
  if (Math.abs(w - sh) <= 1) return sw
  return null
}

export function watchViewport() {
  if (!isIOSStandalone()) return
  const root = document.documentElement
  const update = () => {
    const h = realHeight()
    if (h) root.style.setProperty('--app-h', `${h}px`)
    else root.style.removeProperty('--app-h')
  }
  update()
  window.addEventListener('resize', update)
  window.addEventListener('orientationchange', update)
  window.visualViewport?.addEventListener('resize', update)
  document.addEventListener('visibilitychange', update)
}

/** `bottom` d'un élément fixe ou collant, mesuré depuis le vrai bas de l'écran (voir plus haut). */
export const fromBottom = (offset: string | number = 0) =>
  `calc(100% - var(--app-h, 100%) + ${typeof offset === 'number' ? `${offset}px` : offset})`
