import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { currentUser, hasConsent, runDailyJobs, useDB } from './lib/store'
import { REMOTE } from './lib/supabase'
import Consent from './pages/Consent'
import { useLook } from './ui/look'
import { PageSkeleton, Toaster } from './ui/kit'
import { RestBanner } from './ui/rest'
import { UpdateBanner } from './ui/update'
import { PagePush, Splash } from './ui/motion'
import Auth from './pages/Auth'
import Onboarding from './pages/Onboarding'
import { ClientShell } from './pages/Shell'
import SessionPage from './pages/SessionPage'
import ClientDetail from './pages/ClientDetail'
import { scheduleLocalReminder } from './lib/push'
import { useAuthFlow, useBoot, useHydrations } from './lib/remote'
import ResetPassword from './pages/ResetPassword'
const RecoveryPage = lazy(() => import('./pages/Recovery'))
const WeightPage = lazy(() => import('./pages/Weight'))
const RecordsPage = lazy(() => import('./pages/Records'))
const NutritionPage = lazy(() => import('./pages/Nutrition'))
const AdminPage = lazy(() => import('./pages/Admin'))

export default function App() {
  const db = useDB()
  const me = currentUser(db)
  const loc = useLocation()
  useLook() // re-rend l'app quand le style change
  const boot = useBoot()
  const { recovery } = useAuthFlow()

  useEffect(() => {
    const t = me?.theme
    document.documentElement.dataset.theme = t === 'clair' ? 'light' : t === 'sombre' ? 'dark' : ''
    if (!t || t === 'auto') delete document.documentElement.dataset.theme
  }, [me?.theme])

  useEffect(() => { window.scrollTo(0, 0) }, [loc.pathname])
  const hydrations = useHydrations()
  // jamais sur le cache seul : on attend la version du serveur (sinon un appareil périmé écrase le programme)
  useEffect(() => { if (me && hydrations > 0) runDailyJobs() }, [me?.id, hydrations])
  useEffect(() => { if (me?.notifications) scheduleLocalReminder(me.id, me.reminderTime) }, [me?.id, me?.notifications, me?.reminderTime])

  if (boot === 'booting') return (<><div className="min-h-[100dvh] bg-bg" /><Splash /></>)
  // lien « Mot de passe oublié » ouvert : la session vient du lien, on choisit d'abord le nouveau mot de passe
  if (recovery && me) return (<><ResetPassword /><Toaster /></>)
  if (!me) return (<><Routes><Route path="*" element={<Auth />} /></Routes><UpdateBanner /><Toaster /><Splash /></>)

  // accord RGPD : en ligne, on attend les données du serveur (sinon l'écran s'afficherait à tort avant leur arrivée)
  if (me.role === 'client' && (!REMOTE || hydrations > 0) && !hasConsent(db, me.id)) return (<><Consent me={me} /><Toaster /></>)

  // l'admin (rôle « coach ») a la même app que tout le monde ; sa partie admin est dans Profil
  const admin = me.role === 'coach'
  const home = me.onboarded ? '/app/today' : '/onboarding'
  return (
    <>
      <Routes>
        <Route path="/onboarding" element={<PagePush><Onboarding /></PagePush>} />
        <Route path="/app/*" element={me.onboarded ? <ClientShell /> : <Navigate to="/onboarding" replace />} />
        <Route path="/admin" element={admin ? <PagePush><Suspense fallback={<div className="max-w-xl mx-auto px-4 pt-24"><PageSkeleton /></div>}><AdminPage /></Suspense></PagePush> : <Navigate to="/app/today" replace />} />
        {/* « /coach/client/:id » garde son adresse : les notifications déjà envoyées pointent dessus */}
        <Route path="/coach/client/:id" element={admin ? <PagePush><ClientDetail /></PagePush> : <Navigate to="/app/today" replace />} />
        <Route path="/coach/*" element={<Navigate to={admin ? '/app/profile' : '/app/today'} replace />} />
        <Route path="/diete/:id?" element={<PagePush><Suspense fallback={<div className="max-w-xl mx-auto px-4 pt-24"><PageSkeleton /></div>}><NutritionPage /></Suspense></PagePush>} />
        <Route path="/poids/:id?" element={<PagePush><Suspense fallback={<div className="max-w-xl mx-auto px-4 pt-24"><PageSkeleton /></div>}><WeightPage /></Suspense></PagePush>} />
        <Route path="/records/:id?" element={<PagePush><Suspense fallback={<div className="max-w-xl mx-auto px-4 pt-24"><PageSkeleton /></div>}><RecordsPage /></Suspense></PagePush>} />
        <Route path="/recovery/:id?" element={<PagePush><Suspense fallback={<div className="max-w-xl mx-auto px-4 pt-24"><PageSkeleton /></div>}><RecoveryPage /></Suspense></PagePush>} />
        <Route path="/session/:id" element={<PagePush><SessionPage /></PagePush>} />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Routes>
      <RestBanner />
      <UpdateBanner />
      <Toaster />
      <Splash />
    </>
  )
}
