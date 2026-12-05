import { AnimatePresence, motion } from 'framer-motion'
import { useLocation } from 'react-router-dom'
import { applyUpdate, dismissUpdate, useUpdate } from '@/lib/update'
import { Icon, spring } from './kit'

/** Bandeau « Nouvelle version de MIND ». Masqué pendant une séance et l'inscription : on n'interrompt jamais une saisie. */
export function UpdateBanner() {
  const { available, applying, dismissed } = useUpdate()
  const { pathname } = useLocation()
  const busy = pathname.startsWith('/session/') || pathname.startsWith('/onboarding')
  const show = available && !dismissed && !busy
  return (
    <AnimatePresence>
      {show && (
        <motion.div key="update" className="fixed top-0 inset-x-0 z-50 pt-safe px-3 pointer-events-none flex justify-center"
          initial={{ y: -60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -40, opacity: 0 }} transition={spring}>
          <div role="status" className="pointer-events-auto mt-2 w-full max-w-md glass-strong border border-sep rounded-[22px] pl-3.5 pr-2 py-2 flex items-center gap-3" style={{ boxShadow: 'var(--shadow-float)' }}>
            <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: 'color-mix(in srgb, var(--accent) 16%, transparent)', color: 'var(--accent)' }}>
              <Icon name="sparkle" size={19} />
            </div>
            <div className="flex-1 min-w-0 leading-tight">
              <div className="text-[14.5px] font-bold">Nouvelle version</div>
              <div className="text-[12.5px] text-muted">Des nouveautés t'attendent</div>
            </div>
            <button className="tap rounded-full px-3.5 h-9 text-[14px] font-bold shrink-0 disabled:opacity-60" disabled={applying}
              style={{ color: '#fff', background: 'var(--accent)' }} onClick={() => void applyUpdate()}>
              {applying ? 'Mise à jour…' : 'Mettre à jour'}
            </button>
            {!applying && (
              <button aria-label="Plus tard" className="tap w-8 h-8 rounded-full flex items-center justify-center text-muted shrink-0" onClick={dismissUpdate}>
                <Icon name="x" size={16} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
