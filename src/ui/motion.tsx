import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/** Fondu entre onglets (la barre d'onglets, hors de ce conteneur, ne bouge pas). */
export function PageFade({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <motion.div key={pathname} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2, ease: 'easeOut' }}>
      {children}
    </motion.div>
  )
}

/**
 * Pousser un écran de détail : il glisse depuis la droite avec un ressort, comme une navigation iOS.
 * En retour (bouton Retour), simple fondu. La barre de navigation fixe suit l'écran pendant le glissement.
 */
export function PagePush({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const type = useNavigationType()
  const push = type === 'PUSH'
  return (
    <motion.div key={pathname} className="min-h-full bg-bg"
      initial={push ? { x: '32%', opacity: 0.4 } : { opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={push ? { type: 'spring', stiffness: 360, damping: 38, mass: 0.9 } : { duration: 0.2 }}
      style={push ? { boxShadow: '-24px 0 40px -20px rgba(0,0,0,.45)' } : undefined}>
      {children}
    </motion.div>
  )
}

/** Logo MIND : l'icône d'accueil « Couchant » (même dessin que public/icon.svg), pour les écrans de connexion. */
export function Logo({ size = 96, radius }: { size?: number; radius?: number }) {
  const id = useId().replace(/:/g, '')
  const fade = (n: string, a: number) => (
    <linearGradient id={`${id}${n}`} gradientUnits="userSpaceOnUse" x1="0" y1="4" x2="0" y2="49">
      <stop offset="0" stopColor="#FDFDFD" stopOpacity={a} /><stop offset=".3" stopColor="#FDFDFD" stopOpacity={a} /><stop offset="1" stopColor="#FDFDFD" stopOpacity="0" />
    </linearGradient>
  )
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" role="img" aria-label="MIND" className="shrink-0"
      style={{ borderRadius: radius ?? size * 0.225, boxShadow: '0 14px 34px -12px rgba(255,76,43,.45)' }}>
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#080F1B" /><stop offset=".55" stopColor="#3B1A1E" /><stop offset="1" stopColor="#FF4C2B" />
        </linearGradient>
        {fade('b1', 0.35)}{fade('b2', 0.7)}{fade('b3', 1)}
      </defs>
      <rect width="512" height="512" fill={`url(#${id}bg)`} />
      <g transform="translate(41 96) scale(8.5)">
        <g transform="skewX(-20)">
          <rect x="18" y="26" width="10" height="29" rx="2" fill={`url(#${id}b1)`} />
          <rect x="30" y="15" width="10" height="40" rx="2" fill={`url(#${id}b2)`} />
          <rect x="42" y="4" width="10" height="51" rx="2" fill={`url(#${id}b3)`} />
        </g>
      </g>
    </svg>
  )
}

/** Barres du logo (« Trois allures ») : gris ardoise, vermillon, crème, penchées comme une foulée. */
const BARS = [
  { x: 18, y: 26, h: 18, fill: '#5A6270' },
  { x: 31, y: 15, h: 29, fill: '#FF4C2B' },
  { x: 44, y: 4, h: 40, fill: '#FDFDFD' },
]

/**
 * Écran de démarrage, une fois par session (ou avec « ?splash » dans l'adresse, pour le revoir) :
 * sur fond noir, le signe sort du flou et ses barres s'allument une à une (« Charge »),
 * le nom se dévoile de gauche à droite (« Sprint »), puis le slogan. Environ 1 s, puis fondu.
 */
export function Splash() {
  const [show, setShow] = useState(() => {
    try { return location.search.includes('splash') || !sessionStorage.getItem('mind.splash') } catch { return true }
  })
  useEffect(() => {
    if (!show) return
    try { sessionStorage.setItem('mind.splash', '1') } catch { /* ok */ }
    const t = setTimeout(() => setShow(false), 1700)
    return () => clearTimeout(t)
  }, [show])
  const snap = [0.2, 0.9, 0.3, 1] as const
  return (
    <AnimatePresence>
      {show && (
        <motion.div key="splash" className="fixed inset-0 z-[100] flex items-center justify-center pointer-events-none" style={{ background: '#000' }}
          initial={{ opacity: 1 }} exit={{ opacity: 0, scale: 1.04 }} transition={{ duration: 0.45, ease: 'easeOut' }}>
          <div className="relative flex items-start" style={{ gap: 21 }} role="img" aria-label="MIND — Tout est dans le MIND">
            {/* « Charge » : le signe sort du flou en grossissant, dépasse un peu, se cale */}
            <motion.svg width={98} height={70} viewBox="0 4 56 40" style={{ overflow: 'visible' }} aria-hidden="true"
              initial={{ opacity: 0, scale: 0.55, filter: 'blur(14px)' }}
              animate={{ opacity: 1, scale: [0.55, 1.1, 1], filter: 'blur(0px)' }}
              transition={{ duration: 0.54, times: [0, 0.67, 1], ease: [0.2, 0.8, 0.3, 1], opacity: { duration: 0.36 }, filter: { duration: 0.36 } }}>
              <g transform="skewX(-20)">
                {BARS.map((b, i) => (
                  <motion.rect key={i} x={b.x} y={b.y} width={9} height={b.h} rx={2} fill={b.fill} style={{ originX: 0.5, originY: 1 }}
                    initial={{ opacity: 0.15, scaleY: 0.6 }} animate={{ opacity: 1, scaleY: [0.6, 1.15, 1] }}
                    transition={{ delay: 0.27 + i * 0.08, duration: 0.24, ease: 'easeOut' }} />
                ))}
              </g>
            </motion.svg>
            <div className="flex flex-col items-start" style={{ gap: 14 }} aria-hidden="true">
              {/* « Sprint » : le nom se dévoile de gauche à droite avec un léger élan */}
              <motion.div initial={{ clipPath: 'inset(0% 100% 0% 0%)', x: -10 }} animate={{ clipPath: 'inset(0% 0% 0% 0%)', x: 0 }}
                transition={{ delay: 0.3, duration: 0.3, ease: snap }}>
                <svg width={174} height={45} viewBox="0 0 174 45" style={{ overflow: 'visible', display: 'block' }}>
                  <text x={0} y={44} textLength={174} lengthAdjust="spacing" fill="#FDFDFD"
                    style={{ fontFamily: 'Archivo, sans-serif', fontWeight: 800, fontStretch: '112%', fontSize: 62 }}>MIND</text>
                </svg>
              </motion.div>
              {/* slogan exactement aussi long que MIND (171 : l'italique dépasse un peu à droite) */}
              <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6, duration: 0.24, ease: 'easeOut' }}>
                <svg width={174} height={13} viewBox="0 0 174 13" style={{ overflow: 'visible', display: 'block' }}>
                  <text x={0} y={11.8} textLength={171} lengthAdjust="spacing" fill="#9AA1AC"
                    style={{ fontFamily: 'Archivo, sans-serif', fontWeight: 600, fontStyle: 'italic', fontSize: 16 }}>Tout est dans le MIND</text>
                </svg>
              </motion.div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
