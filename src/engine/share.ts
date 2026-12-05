// Filtres de partage d'une sortie : ce qu'on affiche et quels filtres sont proposés. Pur, sans UI.
// Un filtre n'est proposé que si la sortie a ses données (pas de filtre vide).

import { RECORD_DISTANCES, type RecordDistance, type RunRecordLine } from './records'
import type { ImportedSplit, Program, RaceDistance, Session } from './types'
import { addDays, diffDays, fmtKm } from './utils'

export type FilterId = 'pile' | 'bandeau' | 'colonne' | 'tableau' | 'cycle' | 'record'

export const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'pile', label: 'La Pile' },
  { id: 'bandeau', label: 'Le Bandeau' },
  { id: 'colonne', label: 'Colonne des km' },
  { id: 'tableau', label: 'Tableau des km' },
  { id: 'cycle', label: 'Le Cycle' },
  { id: 'record', label: 'Le Record' },
]

/** Une ligne d'allure : un km (ou une tranche de 5 km), ou le bout restant en fin de sortie. */
export interface PaceRow { label: string; paceSec: number; partial?: boolean }
export interface ShareCycle { week: number; weeks: number; phase: string; race: string; daysLeft: number }
export interface ShareRecord { label: string; seconds: number; prev?: number }
export interface ShareData {
  km: number
  seconds: number
  paceSec: number
  elevation?: number
  /** « Sortie longue », « Course libre »… */
  kind: string
  rows: PaceRow[]
  /** 1 = une ligne par km ; 5 = lignes regroupées par 5 km (sorties longues). */
  step: 1 | 5
  cycle?: ShareCycle
  record?: ShareRecord
}

const RACE_SHORT: Record<RaceDistance, string> = { '5k': '5 km', '10k': '10 km', semi: 'Semi', marathon: 'Marathon' }
const RECORD_TITLE: Record<RecordDistance, string> = { '3k': 'Record 3 km', '5k': 'Record 5 km', '10k': 'Record 10 km', semi: 'Record semi-marathon', marathon: 'Record marathon' }

/** Au-delà, les km sont regroupés par 5 pour que les filtres restent lisibles. */
export const MAX_ROWS = 20
/** En dessous de 0,95 km, c'est le bout restant de la sortie, pas un km complet. */
const FULL_KM = 0.95

/** Une ligne par km, le bout restant en dernier ; au-delà de `max` lignes, regroupées par tranches de 5 km. */
export function paceRows(splits: ImportedSplit[] | undefined, max = MAX_ROWS): { rows: PaceRow[]; step: 1 | 5 } {
  const sp = (splits ?? []).filter((s) => s.km > 0 && s.seconds > 0)
  const full = sp.filter((s) => s.km >= FULL_KM)
  const rest = sp.filter((s) => s.km < FULL_KM)
  const tail: PaceRow[] = rest.length ? [{ label: fmtKm(rest.reduce((a, s) => a + s.km, 0)), paceSec: rest.reduce((a, s) => a + s.seconds, 0) / rest.reduce((a, s) => a + s.km, 0), partial: true }] : []
  if (full.length + tail.length <= max) {
    return { rows: [...full.map((s, i) => ({ label: String(i + 1), paceSec: s.seconds / s.km })), ...tail], step: 1 }
  }
  const rows: PaceRow[] = []
  let doneKm = 0
  for (let i = 0; i < full.length; i += 5) {
    const g = full.slice(i, i + 5)
    const k = g.reduce((a, s) => a + s.km, 0)
    doneKm += k
    rows.push({ label: fmtKm(doneKm), paceSec: g.reduce((a, s) => a + s.seconds, 0) / k, ...(g.length < 5 ? { partial: true } : {}) })
  }
  return { rows: [...rows, ...tail], step: 5 }
}

/** Semaine du plan, phase et compte à rebours, si le programme prépare une course datée pas encore courue. */
export function cycleOf(program: Program | undefined, session: Session): ShareCycle | undefined {
  if (!program?.raceDate || !program.raceDistance || !program.weeks.length) return undefined
  const daysLeft = diffDays(session.date, program.raceDate)
  if (daysLeft < 0) return undefined
  const i = program.weeks.findIndex((w) => w.sessions.some((s) => s.id === session.id) || (w.startDate <= session.date && session.date < addDays(w.startDate, 7)))
  if (i < 0) return undefined
  return { week: i + 1, weeks: program.weeks.length, phase: program.weeks[i].phase, race: RACE_SHORT[program.raceDistance], daysLeft }
}

/**
 * Record battu par cette sortie (la plus longue distance s'il y en a plusieurs), avec le record d'avant.
 * Un tout premier chrono ne compte que si la sortie entière fait la distance.
 */
export function recordOf(lines: RunRecordLine[], session: Session, runId?: string): ShareRecord | undefined {
  for (const { id } of [...RECORD_DISTANCES].reverse()) {
    const line = lines.find((l) => l.distance === id)
    if (!line) continue
    const i = line.history.findIndex((h) => (runId !== undefined && h.runId === runId) || h.sessionId === session.id)
    // un premier chrono pris au milieu d'une sortie plus longue (ex. 10 km d'une sortie longue lente) n'est pas un exploit à partager
    if (i < 0 || (i === 0 && line.history[0].how !== 'entiere')) continue
    return { label: RECORD_TITLE[id], seconds: line.history[i].seconds, ...(i > 0 ? { prev: line.history[i - 1].seconds } : {}) }
  }
  return undefined
}

export function buildShareData(o: {
  km: number; seconds: number; elevation?: number; splits?: ImportedSplit[]; kind: string
  session: Session; program?: Program; records: RunRecordLine[]; runId?: string
}): ShareData {
  const { rows, step } = paceRows(o.splits)
  const cycle = cycleOf(o.program, o.session)
  const record = recordOf(o.records, o.session, o.runId)
  return {
    km: o.km, seconds: o.seconds, paceSec: o.seconds / o.km, kind: o.kind, rows, step,
    ...(o.elevation && o.elevation > 0 ? { elevation: o.elevation } : {}),
    ...(cycle ? { cycle } : {}),
    ...(record ? { record } : {}),
  }
}

/** Filtres proposés pour cette sortie, dans l'ordre d'affichage. */
export function availableFilters(d: ShareData): FilterId[] {
  const withKm = d.rows.filter((r) => !r.partial).length >= 2
  return FILTERS.map((f) => f.id).filter((id) =>
    id === 'colonne' || id === 'tableau' ? withKm : id === 'cycle' ? !!d.cycle : id === 'record' ? !!d.record : true)
}

/** Ligne la plus rapide (hors bout restant), mise en couleur sur les filtres. */
export function fastestRow(rows: PaceRow[]): number {
  let best = -1
  rows.forEach((r, i) => { if (!r.partial && (best < 0 || r.paceSec < rows[best].paceSec)) best = i })
  return best
}
