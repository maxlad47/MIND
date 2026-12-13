// Records : résumé d'une ligne (profil) et carte de la fiche client du coach. La page elle-même est dans pages/Records.tsx.
import { useNavigate } from 'react-router-dom'
import { exerciseOf } from '@/engine/exercises'
import { RECORD_LABEL, liftsOf } from '@/engine/records'
import { fmtKm, fmtTime } from '@/engine/utils'
import { liftRecordsOf, recordSettingsOf, runRecordsOf, type DB } from '@/lib/store'
import { Card, Icon } from './kit'

/** Le meilleur record de course récent et le premier mouvement suivi, ex. « 10 km 46:20 · Développé couché 100 kg ». */
function highlights(db: DB, clientId: string): string[] {
  const out: string[] = []
  const runs = runRecordsOf(db, clientId).filter((l) => l.best)
  const run = runs.sort((a, b) => b.best!.date.localeCompare(a.best!.date))[0]
  if (run) out.push(`${RECORD_LABEL[run.distance]} ${fmtTime(run.best!.seconds)}`)
  for (const id of liftsOf(recordSettingsOf(db, clientId))) {
    const one = liftRecordsOf(db, clientId, id).rm[1]
    if (one) { out.push(`${exerciseOf(id).name} ${fmtKm(one.kg)} kg`); break }
  }
  return out
}

export function recordsSummary(db: DB, clientId: string): string {
  const h = highlights(db, clientId)
  return h.length ? h.join(' · ') : 'Chronos 3 km → marathon, 1RM et records de reps'
}

/** Fiche client du coach : records du client (lecture seule). */
export function RecordsCard({ db, clientId }: { db: DB; clientId: string }) {
  const nav = useNavigate()
  const h = highlights(db, clientId)
  if (!h.length) return null
  return (
    <Card className="p-4 mb-3" onClick={() => nav(`/records/${clientId}`)}>
      <div className="flex items-center justify-between mb-1"><div className="font-bold text-[17px] flex items-center gap-1.5"><Icon name="trophy" size={18} color="var(--warn)" />Records</div><span className="flex items-center gap-0.5 text-[14px] font-semibold" style={{ color: 'var(--accent)' }}>Tout voir<Icon name="chevron" size={16} /></span></div>
      <div className="text-[14px] text-muted">{h.join(' · ')}</div>
    </Card>
  )
}
