import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { hasCarnet, isLibre } from '@/engine/libre'
import { useGarminAuto, useWatchWorkouts } from '@/lib/garmin'
import { currentUser, programOf, useDB } from '@/lib/store'
import { Page, PageSkeleton, TabBar } from '@/ui/kit'
import { PageFade } from '@/ui/motion'
import { FreeSessionsView } from '@/ui/free'
import { ProfileView } from './ProfilePage'
import TodayPage from './Today'
import { ProgramView } from './ProgramPage'
const ProgressView = lazy(() => import('./Progress').then((m) => ({ default: m.ProgressView })))

/** L'app de tout le monde, admin compris (sa partie admin est dans Profil). */
export function ClientShell() {
  const db = useDB()
  const me = currentUser(db)!
  const program = programOf(db, me.id)
  const libre = isLibre(program)
  // « Mes séances » : mode libre, ou sport géré par le client à côté de son programme MIND
  const carnet = hasCarnet(program)
  useGarminAuto(me.id)
  useWatchWorkouts(me.id) // séances de course des 7 prochains jours sur la montre Garmin
  return (
    <>
      <PageFade><Routes>
        <Route path="today" element={<TodayPage clientId={me.id} />} />
        <Route path="sessions" element={carnet ? <Page title="Mes séances"><FreeSessionsView clientId={me.id} /></Page> : <Navigate to="/app/today" replace />} />
        <Route path="program" element={<Page title="Programme"><ProgramView clientId={me.id} /></Page>} />
        <Route path="progress" element={<Page title="Progrès"><Suspense fallback={<PageSkeleton />}><ProgressView clientId={me.id} /></Suspense></Page>} />
        <Route path="profile" element={<Page title="Profil"><ProfileView userId={me.id} /></Page>} />
        <Route path="*" element={<Navigate to="today" replace />} />
      </Routes></PageFade>
      <TabBar tabs={carnet ? [
        { to: '/app/today', label: 'Aujourd\'hui', icon: 'today' },
        { to: '/app/sessions', label: 'Mes séances', icon: 'program' },
        { to: '/app/program', label: libre ? 'Agenda' : 'Programme', icon: 'calendar' },
        { to: '/app/progress', label: 'Progrès', icon: 'progress' },
        { to: '/app/profile', label: 'Profil', icon: 'profile' },
      ] : [
        { to: '/app/today', label: 'Aujourd\'hui', icon: 'today' },
        { to: '/app/program', label: 'Programme', icon: 'program' },
        { to: '/app/progress', label: 'Progrès', icon: 'progress' },
        { to: '/app/profile', label: 'Profil', icon: 'profile' },
      ]} />
    </>
  )
}
