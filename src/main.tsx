import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'framer-motion'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { Splash } from './ui/motion'
import './index.css'
import { ensureSeed } from './lib/seed'
import { REMOTE } from './lib/supabase'
import { initRemote } from './lib/remote'
import { startUpdateWatch } from './lib/update'
import { watchViewport } from './lib/viewport'

watchViewport()
startUpdateWatch()
if (!REMOTE) ensureSeed()
void initRemote()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <HashRouter>
          <App />
          {/* hors de App : une seule instance, que l'app change d'écran (chargement, connexion…) pendant l'animation ou non */}
          <Splash />
        </HashRouter>
      </ErrorBoundary>
    </MotionConfig>
  </StrictMode>,
)
