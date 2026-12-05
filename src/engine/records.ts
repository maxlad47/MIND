// Records : meilleurs chronos de course (3 km → marathon) et records de musculation (1RM, 3RM, 5RM, 10RM, 1RM estimé).
// Tout est recalculé à la volée depuis les sorties et le carnet ; seules les saisies à la main et le choix des mouvements sont stockés.

import { exerciseOf, isTimed } from './exercises'
import { epley } from './strength'
import type { ImportedRun, Session } from './types'
import { isRunType } from '../../shared/garmin/types.ts'

export type RecordDistance = '3k' | '5k' | '10k' | 'semi' | 'marathon'
export const RECORD_DISTANCES: { id: RecordDistance; label: string; km: number }[] = [
  { id: '3k', label: '3 km', km: 3 },
  { id: '5k', label: '5 km', km: 5 },
  { id: '10k', label: '10 km', km: 10 },
  { id: 'semi', label: 'Semi-marathon', km: 21.0975 },
  { id: 'marathon', label: 'Marathon', km: 42.195 },
]
export const RECORD_KM: Record<RecordDistance, number> = Object.fromEntries(RECORD_DISTANCES.map((d) => [d.id, d.km])) as Record<RecordDistance, number>
export const RECORD_LABEL: Record<RecordDistance, string> = Object.fromEntries(RECORD_DISTANCES.map((d) => [d.id, d.label])) as Record<RecordDistance, string>

/** Records de répétitions suivis : meilleure charge soulevée pour au moins N répétitions. */
export const REP_TARGETS = [1, 3, 5, 10] as const
export type RepTarget = (typeof REP_TARGETS)[number]

/** Mouvements suivis par défaut (tant que le client n'a rien choisi). */
export const DEFAULT_LIFTS = ['dev_couche_barre', 'squat_barre', 'souleve_terre', 'dev_militaire_barre']

/** Record saisi à la main : un chrono (course) ou une série (muscu). */
export interface ManualRecord {
  id: string
  clientId: string
  sport: 'course' | 'muscu'
  date: string
  distance?: RecordDistance
  seconds?: number
  /** Chrono de compétition (dossard). */
  official?: boolean
  exerciseId?: string
  kg?: number
  reps?: number
  note?: string
}

/** Mouvements de musculation suivis dans la rubrique Records (un enregistrement par client). */
export interface RecordSettings { id: string; clientId: string; lifts: string[] }

export const liftsOf = (s: RecordSettings | undefined): string[] => s?.lifts ?? DEFAULT_LIFTS

// ------------------------------------------------------------------ course

/** Allure plus rapide que 2:30/km : erreur de GPS, vélo… on l'ignore. */
const MIN_PACE = 150
/** Une activité entière compte pour une distance si elle mesure entre −1 % et +8 % de celle-ci (écart de GPS, détours). */
const WHOLE_LO = 0.99, WHOLE_HI = 1.08

export type RecordHow = 'entiere' | 'troncon' | 'manuel'
export interface RunBest {
  distance: RecordDistance
  seconds: number
  date: string
  how: RecordHow
  official?: boolean
  /** Sortie importée d'où vient le chrono. */
  runId?: string
  /** Séance (saisie sans montre) d'où vient le chrono. */
  sessionId?: string
  /** Record saisi à la main. */
  manualId?: string
  /** Distance de toute la sortie, quand le record est un tronçon d'une sortie plus longue. */
  ofKm?: number
}

/**
 * Meilleurs efforts d'une sortie pour chaque distance : la sortie entière (si sa distance colle), ou le meilleur
 * enchaînement de kilomètres consécutifs (splits) à l'intérieur d'une sortie plus longue.
 */
export function bestEfforts(run: { km: number; seconds: number; splits?: { km: number; seconds: number }[] }): Partial<Record<RecordDistance, { seconds: number; how: RecordHow }>> {
  const out: Partial<Record<RecordDistance, { seconds: number; how: RecordHow }>> = {}
  const keep = (d: RecordDistance, seconds: number, how: RecordHow) => {
    if (!(seconds > 0) || seconds / RECORD_KM[d] < MIN_PACE) return
    if (!out[d] || seconds < out[d]!.seconds - 0.5) out[d] = { seconds: Math.round(seconds), how }
  }
  for (const { id, km: D } of RECORD_DISTANCES) {
    if (run.km >= D * WHOLE_LO && run.km <= D * WHOLE_HI && run.seconds > 0) keep(id, (run.seconds * D) / run.km, 'entiere')
    const sp = run.splits ?? []
    const n = Math.floor(D + 1e-6), frac = D - n
    if (n < 1 || sp.length < n || run.km < D * 1.02) continue // tronçon : seulement dans une sortie nettement plus longue
    for (let i = 0; i + n <= sp.length; i++) {
      const win = sp.slice(i, i + n)
      if (win.some((s) => s.km < 0.98 || s.km > 1.02 || !(s.seconds > 0))) continue
      let t = win.reduce((a, s) => a + s.seconds, 0)
      if (frac > 0.001) {
        const next = sp[i + n]
        if (!next || next.km < frac || !(next.seconds > 0)) continue
        t += (frac * next.seconds) / next.km
      }
      keep(id, t, 'troncon')
    }
  }
  return out
}

export interface RunRecordInput { runs: ImportedRun[]; sessions: Session[]; manual: ManualRecord[] }

/** Tous les chronos candidats, toutes sources confondues (une sortie peut en donner un par distance). */
export function runCandidates({ runs, sessions, manual }: RunRecordInput): RunBest[] {
  const out: RunBest[] = []
  for (const r of runs) {
    if (!isRunType(r.activityType) || r.asPlanned) continue
    const eff = bestEfforts(r)
    for (const [d, e] of Object.entries(eff) as [RecordDistance, { seconds: number; how: RecordHow }][]) {
      out.push({ distance: d, seconds: e.seconds, date: r.startAt.slice(0, 10), how: e.how, runId: r.id, ...(e.how === 'troncon' ? { ofKm: r.km } : {}) })
    }
  }
  // sorties saisies sans montre ni import (« Sortie libre », ancienne saisie) : la sortie entière seulement
  for (const s of sessions) {
    const l = s.runLog
    if (s.sport !== 'course' || s.status !== 'faite' || !l || l.importedRunId || !(l.km > 0) || !(l.seconds > 0)) continue
    const eff = bestEfforts({ km: l.km, seconds: l.seconds })
    for (const [d, e] of Object.entries(eff) as [RecordDistance, { seconds: number; how: RecordHow }][]) {
      out.push({ distance: d, seconds: e.seconds, date: s.date, how: e.how, sessionId: s.id })
    }
  }
  for (const m of manual) {
    if (m.sport !== 'course' || !m.distance || !(m.seconds! > 0)) continue
    out.push({ distance: m.distance, seconds: m.seconds!, date: m.date, how: 'manuel', manualId: m.id, ...(m.official ? { official: true } : {}) })
  }
  return out
}

export interface RunRecordLine {
  distance: RecordDistance
  best?: RunBest
  /** Records successifs, du plus ancien au plus récent (chaque ligne bat la précédente). */
  history: RunBest[]
}

/** Record et progression pour chacune des 5 distances. À égalité, le plus ancien garde le record. */
export function runRecords(input: RunRecordInput): RunRecordLine[] {
  const all = runCandidates(input)
  return RECORD_DISTANCES.map(({ id }) => {
    const list = all.filter((c) => c.distance === id).sort((a, b) => a.date.localeCompare(b.date) || a.seconds - b.seconds)
    const history: RunBest[] = []
    for (const c of list) if (!history.length || c.seconds < history[history.length - 1].seconds) history.push(c)
    return { distance: id, best: history[history.length - 1], history }
  })
}

/** VMA (km/h) d'après un chrono, par la même règle que le formulaire : équivalent 10 km (Riegel) ≈ 90 % de la VMA. */
export function vmaFromRecord(distance: RecordDistance, seconds: number): number {
  const t10 = seconds * Math.pow(10 / RECORD_KM[distance], 1.06)
  return Math.round(((10 / (t10 / 3600)) / 0.9) * 10) / 10
}

export const recordKey = (b: Pick<RunBest, 'distance' | 'date' | 'seconds'>) => `rec:${b.distance}:${b.date}:${Math.round(b.seconds)}`

// ------------------------------------------------------------------ musculation

export interface LiftEntry { date: string; kg: number; reps: number; sessionId?: string; manualId?: string }

/** Séries réelles d'un exercice (carnet + saisies à la main) : charge > 0 et au moins une répétition. */
export function liftEntries(sessions: Session[], manual: ManualRecord[], exerciseId: string): LiftEntry[] {
  if (isTimed(exerciseId)) return []
  const out: LiftEntry[] = []
  for (const s of sessions) {
    if (s.sport !== 'muscu') continue
    for (const e of s.exercises ?? []) {
      if (e.exerciseId !== exerciseId) continue
      for (const l of e.logs) if (l.kg > 0 && l.reps >= 1) out.push({ date: s.date, kg: l.kg, reps: l.reps, sessionId: s.id })
    }
  }
  for (const m of manual) {
    if (m.sport === 'muscu' && m.exerciseId === exerciseId && m.kg! > 0 && m.reps! >= 1) out.push({ date: m.date, kg: m.kg!, reps: m.reps!, manualId: m.id })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** Au-delà de 12 répétitions, le 1RM estimé n'a plus de sens. */
const E1RM_MAX_REPS = 12

export interface LiftRecords {
  exerciseId: string
  /** Meilleure charge pour au moins N répétitions (le plus ancien à égalité). */
  rm: Record<RepTarget, LiftEntry | undefined>
  /** Meilleur 1RM estimé (Epley), et la série d'où il vient. */
  e1rm?: { value: number; entry: LiftEntry }
  /** 1RM estimé du meilleur jour, pour la courbe. */
  history: { date: string; e1: number }[]
}

export function liftRecords(exerciseId: string, entries: LiftEntry[]): LiftRecords {
  const rm = {} as Record<RepTarget, LiftEntry | undefined>
  for (const n of REP_TARGETS) {
    let best: LiftEntry | undefined
    for (const e of entries) if (e.reps >= n && (!best || e.kg > best.kg || (e.kg === best.kg && e.date < best.date))) best = e
    rm[n] = best
  }
  let e1rm: LiftRecords['e1rm']
  const byDay = new Map<string, number>()
  for (const e of entries) {
    if (e.reps > E1RM_MAX_REPS) continue
    const v = Math.round(epley(e.kg, e.reps) * 10) / 10
    if (!e1rm || v > e1rm.value) e1rm = { value: v, entry: e }
    byDay.set(e.date, Math.max(byDay.get(e.date) ?? 0, v))
  }
  const history = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, e1]) => ({ date, e1 }))
  return { exerciseId, rm, ...(e1rm ? { e1rm } : {}), history }
}

/** Records de répétitions battus par une séance (comparés à tout ce qui précède). Rien si l'exercice n'avait encore aucune série. */
export function repRecordsBeaten(session: Session, before: LiftEntry[], exerciseId: string): { n: RepTarget; kg: number }[] {
  const now = liftEntries([session], [], exerciseId)
  if (!now.length || !before.length) return []
  const out: { n: RepTarget; kg: number }[] = []
  for (const n of REP_TARGETS) {
    const prev = Math.max(0, ...before.filter((e) => e.reps >= n).map((e) => e.kg))
    const cur = Math.max(0, ...now.filter((e) => e.reps >= n).map((e) => e.kg))
    if (cur > prev && prev > 0) out.push({ n, kg: cur })
  }
  // un 3RM battu à 100 kg qui bat aussi le 1RM à 100 kg : on garde le plus parlant (le plus de répétitions) pour la même charge
  return out.filter((r) => !out.some((o) => o.kg === r.kg && o.n > r.n))
}

export const liftName = (id: string): string => exerciseOf(id).name
