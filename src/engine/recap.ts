// Bilan d'une période (mois ou année) : km, séances, records, régularité. Pur, sans interface.

import { doneSetsOf } from './formats'
import { RECORD_LABEL, type RunRecordLine } from './records'
import type { Session } from './types'
import { addDays, diffDays, mondayOf } from './utils'

export type RecapPeriod = 'mois' | 'mois-1' | 'annee'

export interface Recap {
  /** « Décembre 2026 », « 2026 ». */
  label: string
  from: string
  to: string
  runKm: number
  runs: number
  runSeconds: number
  longestKm: number
  strength: number
  sets: number
  done: number
  planned: number
  /** Semaines avec au moins une séance faite, sur les semaines écoulées de la période. */
  activeWeeks: number
  weeks: number
  /** « Record 10 km », « 3 records muscu ». */
  records: string[]
}

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']

/** Bornes et nom de la période, jusqu'à aujourd'hui au plus. */
export function periodOf(p: RecapPeriod, today: string): { from: string; to: string; label: string } {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  if (p === 'annee') return { from: `${y}-01-01`, to: today, label: String(y) }
  const [yy, mm] = p === 'mois' ? [y, m] : m === 1 ? [y - 1, 12] : [y, m - 1]
  const from = `${yy}-${String(mm).padStart(2, '0')}-01`
  const end = addDays(`${mm === 12 ? yy + 1 : yy}-${String(mm === 12 ? 1 : mm + 1).padStart(2, '0')}-01`, -1)
  return { from, to: end < today ? end : today, label: `${MONTHS[mm - 1]} ${yy}` }
}

export function buildRecap(o: { sessions: Session[]; runRecords: RunRecordLine[]; liftRecordDates: string[]; period: RecapPeriod; today: string }): Recap {
  const { from, to, label } = periodOf(o.period, o.today)
  const inP = o.sessions.filter((s) => s.date >= from && s.date <= to && s.status !== 'sautee')
  const done = inP.filter((s) => s.status === 'faite')
  const runs = done.filter((s) => s.sport === 'course' && s.runLog && s.runLog.km > 0)
  const strength = done.filter((s) => s.sport === 'muscu')
  const weeksSet = new Set(done.map((s) => mondayOf(s.date)))
  const weeks = Math.max(1, Math.floor(diffDays(mondayOf(from), mondayOf(to)) / 7) + 1)
  const records: string[] = []
  for (const line of o.runRecords) {
    if (line.best && line.best.date >= from && line.best.date <= to) records.push(`Record ${RECORD_LABEL[line.distance]}`)
  }
  const lifts = o.liftRecordDates.filter((d) => d >= from && d <= to).length
  if (lifts) records.push(`${lifts} record${lifts > 1 ? 's' : ''} muscu`)
  return {
    label, from, to,
    runKm: Math.round(runs.reduce((a, s) => a + s.runLog!.km, 0) * 10) / 10,
    runs: runs.length,
    runSeconds: runs.reduce((a, s) => a + s.runLog!.seconds, 0),
    longestKm: runs.reduce((a, s) => Math.max(a, s.runLog!.km), 0),
    strength: strength.length,
    sets: strength.reduce((a, s) => a + (s.exercises ?? []).reduce((b, e) => b + doneSetsOf(e), 0), 0),
    done: done.length,
    planned: inP.filter((s) => s.status === 'faite' || s.status === 'manquee' || s.date < o.today).length,
    activeWeeks: weeksSet.size,
    weeks,
    records,
  }
}
