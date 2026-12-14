// Fractionné : à partir des tours de la montre, MIND retrouve la structure de la séance (échauffement, fractions, récups,
// retour au calme), la nomme (« 10 × 400 m · récup 1'00 ») et, si la séance était prévue, la compare au plan.
// Les tours viennent : d'un entraînement programmé dans Garmin (la montre écrit le rôle de chaque tour), du bouton Lap,
// ou du tour automatique au km (ex. 3 × 2000 m, récup 1 km : deux tours rapides qui se suivent font une fraction).
// TypeScript pur, sans interface.

import type { ImportedLap, LapRole, RunBlock, Session } from './types'
import { fmtKm, fmtPace } from './utils'

export interface Phase {
  role: LapRole
  /** Index des tours de la montre qui composent la phase. */
  laps: number[]
  meters: number
  seconds: number
  /** 0 = sur place (récup arrêtée). */
  paceSec: number
  avgHr?: number
}

export interface PlannedRep { meters?: number; seconds?: number; paceSec?: number; recSec?: number; /** Index du bloc dans le plan. */ block?: number }
export interface RepCheck { planned: PlannedRep; done?: Phase; /** 0 à 1. */ score: number; /** Écart à l'allure cible (+ = plus lent). */ deltaPct?: number; inPace?: boolean }

export interface PlanCheck {
  /** 0 à 100. */
  score: number
  planned: number
  done: number
  /** Fractions avec une allure cible, et celles tenues à ±3 %. */
  withTarget: number
  inPace: number
  recPlannedSec?: number
  recAvgSec?: number
  /** Une par fraction prévue, dans l'ordre du plan. */
  reps: RepCheck[]
  /** Pour chaque fraction faite : sa comparaison au plan (absente si elle est en plus). */
  byRep: (RepCheck | undefined)[]
  /** Pour chaque récup faite : la durée prévue (celle du bloc de la fraction qui la précède). */
  recPlanned: (number | undefined)[]
  /** « 10/10 fractions », « 8 dans l'allure », « récups un peu longues (1'15 au lieu de 1'00) ». */
  details: string[]
}

export interface IntervalAnalysis {
  /** `montre` : rôles écrits par la montre (entraînement programmé) ; `tours` : déduits de l'allure des tours. */
  source: 'montre' | 'tours'
  warmup?: Phase
  reps: Phase[]
  recoveries: Phase[]
  cooldown?: Phase
  /** « 10 × 400 m », « 6 × 1'00 », « 200-400-600-400-200 m ». */
  label: string
  /** « récup 1'00 », « récup 1 km », « récup 1'30 sur place ». */
  recLabel?: string
  avgPaceSec: number
  fastestSec: number
  slowestSec: number
  /** Une phrase : régularité ou baisse en fin de séance. */
  summary: string
  plan?: PlanCheck
}

/** Marge d'allure d'une fraction réussie. */
export const PACE_TOLERANCE = 0.03

// ------------------------------------------------------------------ outils

const MOVING_M = 20
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const mean = (xs: number[]) => sum(xs) / xs.length
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
/** Écart relatif (max − min) / médiane. */
const spread = (xs: number[]) => { const m = median(xs); return m > 0 ? (Math.max(...xs) - Math.min(...xs)) / m : Infinity }
/** Écart médian à la médiane, relatif : insensible à une seule valeur à part. */
const dispersion = (xs: number[]) => { const m = median(xs); return m > 0 ? median(xs.map((x) => Math.abs(x - m))) / m : Infinity }
const lapPace = (l: ImportedLap) => (l.meters >= MOVING_M ? l.avgPaceSec || l.seconds / (l.meters / 1000) : Infinity)

/** Durée de récup : « 45 s », « 1'00 », « 2'30 ». */
export const fmtRec = (sec: number): string => {
  const s = Math.round(sec)
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}'${String(s % 60).padStart(2, '0')}`
}

const CLASSIC = [100, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200, 1500, 1600, 2000, 2500, 3000, 4000, 5000]
/** Distance lue par le GPS → distance de piste la plus proche (392 m → 400 m), sinon arrondie. */
export function roundDistance(m: number): number {
  const near = CLASSIC.reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a))
  if (Math.abs(near - m) <= near * 0.06) return near
  return m >= 1000 ? Math.round(m / 100) * 100 : Math.round(m / 50) * 50
}
export const fmtDistance = (m: number): string => (m >= 1000 ? `${fmtKm(m / 1000)} km` : `${m} m`)

function phaseOf(role: LapRole, laps: ImportedLap[], idx: number[]): Phase {
  const ls = idx.map((i) => laps[i])
  const meters = sum(ls.map((l) => l.meters)), seconds = sum(ls.map((l) => l.seconds))
  const withHr = ls.filter((l) => l.avgHr)
  const hrSec = sum(withHr.map((l) => l.seconds))
  return {
    role, laps: idx, meters, seconds,
    paceSec: meters >= MOVING_M ? Math.round(seconds / (meters / 1000)) : 0,
    avgHr: withHr.length ? Math.round(hrSec ? sum(withHr.map((l) => l.avgHr! * l.seconds)) / hrSec : mean(withHr.map((l) => l.avgHr!))) : undefined,
  }
}

/** Tour parasite : double appui sur Lap, fin d'entraînement (quelques mètres, quelques secondes). Il prend le rôle de son voisin. */
const isTiny = (l: ImportedLap) => l.meters < MOVING_M && l.seconds < 15
const isMoving = (l: ImportedLap) => l.meters >= MOVING_M

/**
 * Les tours parasites (`undefined`) prennent le rôle d'un voisin, de préférence pas celui d'une fraction : collés à une fraction,
 * leurs secondes à l'arrêt fausseraient son allure.
 */
function fillTiny(roles: (LapRole | undefined)[]): LapRole[] {
  const real = (i: number, step: number): LapRole | undefined => { for (let k = i + step; k >= 0 && k < roles.length; k += step) if (roles[k]) return roles[k]; return undefined }
  return roles.map((r, i) => {
    if (r) return r
    const prev = real(i, -1), next = real(i, 1)
    if (!prev) return next === 'effort' || !next ? 'echauffement' : next
    if (prev === 'effort' && next && next !== 'effort') return next
    return prev
  })
}

/** Tours de même longueur (tour automatique au km, ou autre distance) : le dernier, souvent partiel, ne compte pas. */
function isAutoLap(laps: ImportedLap[]): boolean {
  const body = laps.slice(0, -1).filter(isMoving)
  if (body.length < 3) return false
  const m = median(body.map((l) => l.meters))
  return body.filter((l) => Math.abs(l.meters - m) <= m * 0.03).length >= body.length * 0.8
}

/**
 * Rôles écrits par la montre (entraînement programmé), pris comme indice et non comme vérité : un tour « échauffement » ou
 * « retour au calme » couru à l'allure des fractions, et aussi long qu'elles, est une fraction (ex. entraînement arrêté avant la fin,
 * fractions suivantes faites au bouton Lap). Un tour « effort » sur place n'est pas une fraction.
 */
function watchRoles(laps: ImportedLap[]): LapRole[] | undefined {
  // sans entraînement programmé, la montre marque tous les tours « effort » : ces rôles ne disent rien
  if (!laps.some((l) => l.role && l.role !== 'effort')) return undefined
  const eff = laps.filter((l) => l.role === 'effort' && isMoving(l) && !isTiny(l))
  if (!eff.length) return undefined
  const maxPace = Math.max(...eff.map(lapPace)) * 1.05
  const minLen = median(eff.map((l) => l.meters)) * 0.5
  return fillTiny(laps.map((l) => {
    if (isTiny(l)) return undefined
    if (l.role === 'effort') return isMoving(l) ? 'effort' : 'recup'
    if (l.role === 'recup') return 'recup'
    if (isMoving(l) && lapPace(l) <= maxPace && l.meters >= minLen) return 'effort'
    return l.role ?? 'recup'
  }))
}

/**
 * Rôle de chaque tour d'après son allure : rapide (effort) ou lent, coupés au plus grand écart d'allure entre deux tours.
 * Les tours plus lents que 1,35 × le plus rapide (trot lent, marche, arrêt) sont ramenés à ce plafond : ils ne créent pas
 * de faux écart entre l'échauffement et une récup marchée.
 * Rien si les deux groupes ne se distinguent pas assez (sortie régulière, simple dénivelé).
 */
function inferRoles(laps: ImportedLap[], auto: boolean): LapRole[] | undefined {
  const real = laps.filter((l) => !isTiny(l))
  const moving = real.filter(isMoving).map(lapPace)
  if (moving.length < 3) return undefined
  const cap = Math.min(...moving) * 1.35
  const v = real.map((l) => Math.min(lapPace(l), cap))
  const sorted = [...new Set(v)].sort((a, b) => a - b)
  let gap = 1, thr = 0
  for (let k = 1; k < sorted.length; k++) {
    const g = sorted[k] / sorted[k - 1]
    if (g > gap) { gap = g; thr = (sorted[k - 1] + sorted[k]) / 2 }
  }
  if (gap < 1.05) return undefined
  const fast = v.filter((x) => x < thr), slow = v.filter((x) => x >= thr)
  if (mean(slow) / mean(fast) < (auto ? 1.15 : 1.1)) return undefined
  return fillTiny(laps.map((l) => (isTiny(l) ? undefined : Math.min(lapPace(l), cap) < thr ? 'effort' : 'recup')))
}

/**
 * Récup active en alternance (ex. 1'30 vite / 1'30 moins vite) : des tours au temps, un sur deux plus rapide que ses deux voisins.
 * Seulement sur des tours de même durée (jamais sur un tour au km : un parcours vallonné alternerait aussi).
 */
function alternating(laps: ImportedLap[], idx: number[]): Map<number, LapRole> | undefined {
  const ls = idx.filter((i) => isMoving(laps[i]) && !isTiny(laps[i]))
  if (ls.length < 6 || spread(ls.map((i) => laps[i].seconds)) > 0.1) return undefined
  const p = ls.map((i) => lapPace(laps[i]))
  const even = p.filter((_, k) => k % 2 === 0), odd = p.filter((_, k) => k % 2 === 1)
  const fastEven = mean(even) < mean(odd)
  if ((fastEven ? mean(odd) / mean(even) : mean(even) / mean(odd)) < 1.05) return undefined
  const out = new Map<number, LapRole>()
  for (let k = 0; k < p.length; k++) {
    const fast = (k % 2 === 0) === fastEven
    const nb = [p[k - 1], p[k + 1]].filter((x) => x !== undefined)
    if (fast ? nb.some((n) => n <= p[k]) : nb.some((n) => n >= p[k])) return undefined
    out.set(ls[k], fast ? 'effort' : 'recup')
  }
  return out
}

interface Group { effort: boolean; idx: number[] }
function groupsOf(roles: LapRole[]): Group[] {
  const groups: Group[] = []
  roles.forEach((r, i) => {
    const effort = r === 'effort'
    const g = groups[groups.length - 1]
    if (g && g.effort === effort) g.idx.push(i); else groups.push({ effort, idx: [i] })
  })
  return groups
}

// ------------------------------------------------------------------ plan

/** Blocs répétés d'une séance prévue (ex. 10 × 400 m). */
const isRep = (b: RunBlock) => (b.reps ?? 1) > 1 || !!b.interval
export const intervalBlocks = (s: Session): RunBlock[] => (s.run?.blocks ?? []).filter((b) => isRep(b) && b.paceSec)

/** Fractions prévues, dans l'ordre des blocs (blocs répétés et fractions dépliées, avec ou sans allure cible), avec la récup de leur bloc. */
export const plannedReps = (s: Session): PlannedRep[] =>
  (s.run?.blocks ?? []).filter(isRep)
    .flatMap((b, block) => Array.from({ length: b.reps ?? 1 }, () => ({ meters: b.meters, seconds: b.seconds, paceSec: b.paceSec, recSec: b.recSec, block })))

/** Même nature qu'une fraction prévue : distance à ±15 %, ou durée à ±10 %. */
const fits = (p: PlannedRep, d: Phase) =>
  (p.meters ? Math.abs(d.meters - p.meters) <= p.meters * 0.15 : false) || (p.seconds ? Math.abs(d.seconds - p.seconds) <= p.seconds * 0.1 : false)

/**
 * Chaque fraction faite, dans l'ordre, prend la première fraction prévue encore libre de même nature (un 500 m face à un 500 m,
 * même si le plan range les 1000 puis les 500 et que la séance les alterne) ; sinon la première libre.
 * Renvoie, pour chaque fraction faite, l'index de la fraction prévue (ou -1 : en plus).
 */
function assign(planned: PlannedRep[], reps: Phase[]): number[] {
  const used = planned.map(() => false)
  return reps.map((d) => {
    let k = planned.findIndex((p, i) => !used[i] && fits(p, d))
    if (k < 0) k = planned.findIndex((_, i) => !used[i])
    if (k >= 0) used[k] = true
    return k
  })
}

/** Score d'une fraction : pleine dans ±3 % de l'allure cible, puis décroît jusqu'à 0 à ±15 % ; réduite si elle a été écourtée. */
function repCheck(p: PlannedRep, d?: Phase): RepCheck {
  if (!d) return { planned: p, score: 0 }
  let score = 1, deltaPct: number | undefined, inPace: boolean | undefined
  if (p.paceSec && d.paceSec > 0) {
    deltaPct = (d.paceSec - p.paceSec) / p.paceSec
    const a = Math.abs(deltaPct)
    inPace = a <= PACE_TOLERANCE + 1e-9
    score = inPace ? 1 : Math.max(0, 1 - (a - PACE_TOLERANCE) / 0.12)
  }
  const volume = p.meters ? d.meters / p.meters : p.seconds ? d.seconds / p.seconds : 1
  if (volume < 0.9) score *= Math.max(0, volume)
  return { planned: p, done: d, score, deltaPct, inPace }
}

/** Récup : pleine jusqu'à +15 % de la durée prévue, puis décroît jusqu'à 0 au double. Une récup plus courte ne pénalise pas. */
const recScore = (actual: number, planned: number) => { const r = actual / planned; return r <= 1.15 ? 1 : Math.max(0, 1 - (r - 1.15) / 0.85) }

/** Les récups comptent un peu : 15 % du score. */
const REC_WEIGHT = 0.15

export function checkPlan(a: Pick<IntervalAnalysis, 'reps' | 'recoveries'>, s: Session): PlanCheck | undefined {
  const planned = plannedReps(s)
  if (!planned.length) return undefined
  const slot = assign(planned, a.reps)
  const reps = planned.map((p, i) => repCheck(p, a.reps[slot.indexOf(i)]))
  const byRep = slot.map((k) => (k >= 0 ? reps[k] : undefined))
  const repPart = mean(reps.map((r) => r.score))
  // récup k (après la fraction k) : la récup prévue du bloc de cette fraction ; la dernière récup du plan n'existe pas
  const recPlanned = a.recoveries.map((_, k) => (slot[k] >= 0 ? planned[slot[k]].recSec : undefined))
  const pairs = a.recoveries.map((r, k) => ({ actual: r.seconds, planned: recPlanned[k] })).filter((x): x is { actual: number; planned: number } => !!x.planned)
  const recPart = pairs.length ? mean(pairs.map((x) => recScore(x.actual, x.planned))) : undefined
  // arrondi vers le bas : 100 % = tout est parfait
  const score = Math.floor(100 * (recPart === undefined ? repPart : (1 - REC_WEIGHT) * repPart + REC_WEIGHT * recPart) + 1e-9)
  const done = slot.filter((k) => k >= 0).length
  const withTarget = reps.filter((r) => r.done && r.planned.paceSec).length
  const inPace = reps.filter((r) => r.inPace).length
  const details = [`${done}/${planned.length} fractions`]
  if (withTarget) details.push(inPace === withTarget ? (withTarget > 1 ? "toutes dans l'allure" : "dans l'allure") : `${inPace} dans l'allure`)
  if (a.reps.length > done) details.push(`${a.reps.length - done} en plus`)
  const recAvgSec = pairs.length ? Math.round(mean(pairs.map((x) => x.actual))) : undefined
  const recPlannedSec = pairs.length ? Math.round(mean(pairs.map((x) => x.planned))) : undefined
  if (recAvgSec !== undefined && recPlannedSec && recAvgSec > recPlannedSec * 1.15) details.push(`récups un peu longues (${fmtRec(recAvgSec)} au lieu de ${fmtRec(recPlannedSec)})`)
  return { score, planned: planned.length, done, withTarget, inPace, recPlannedSec, recAvgSec, reps, byRep, recPlanned, details }
}

/**
 * Écart moyen des fractions à leur allure cible (+ = plus lent, en fraction : 0,03 = 3 %).
 * Au moins deux fractions mesurées avec une cible, sinon rien.
 */
export function paceGapOf(laps: ImportedLap[] | undefined, s: Session): number | undefined {
  const reps = analyzeIntervals(laps, s)?.plan?.reps.filter((r) => r.deltaPct !== undefined) ?? []
  if (reps.length < 2) return undefined
  return mean(reps.map((r) => r.deltaPct!))
}

/** Score → réponse « Séance respectée ? ». */
export const respectOfScore = (score: number): 'oui' | 'partiel' | 'non' => (score >= 90 ? 'oui' : score >= 60 ? 'partiel' : 'non')

// ------------------------------------------------------------------ nom et synthèse

/** Deux fractions de même nature : même distance (±8 %) ou même durée (±5 %). */
const sameRep = (a: Phase, b: Phase) =>
  Math.abs(a.meters - b.meters) <= 0.08 * Math.max(a.meters, b.meters) || Math.abs(a.seconds - b.seconds) <= 0.05 * Math.max(a.seconds, b.seconds)

/** Une fraction type : « 4'00 » (au temps) si le plan le dit, ou si les durées sont plus constantes que les distances et tombent sur une demi-minute ; sinon « 400 m ». */
function unitOf(reps: Phase[], byTime?: boolean): string {
  const meters = reps.map((r) => r.meters), secs = reps.map((r) => r.seconds)
  const sec = median(secs)
  const roundSec = Math.abs(sec - Math.round(sec / 30) * 30) <= 3
  const time = fmtRec(Math.round(sec / 5) * 5)
  if (spread(secs) <= 0.08 && (byTime || (roundSec && dispersion(secs) < dispersion(meters)))) return time
  if (spread(meters) <= 0.08) return fmtDistance(roundDistance(median(meters)))
  if (spread(secs) <= 0.08) return time
  return fmtDistance(roundDistance(median(meters)))
}

type Shape =
  | { kind: 'simple' }
  /** Blocs qui se suivent : 4 × 4'00 puis 4 × 2'00. */
  | { kind: 'blocs'; groups: Phase[][] }
  /** Motif répété : 4 × (1 km + 500 m). `groups[k]` = les fractions à la position k du motif. */
  | { kind: 'motif'; n: number; groups: Phase[][] }
  | { kind: 'mixte' }

function shapeOf(reps: Phase[]): Shape {
  if (spread(reps.map((r) => r.meters)) <= 0.08 || spread(reps.map((r) => r.seconds)) <= 0.08) return { kind: 'simple' }
  const blocks: Phase[][] = []
  for (const r of reps) { const b = blocks[blocks.length - 1]; if (b && sameRep(b[0], r)) b.push(r); else blocks.push([r]) }
  if (blocks.length >= 2 && blocks.every((b) => b.length >= 2)) return { kind: 'blocs', groups: blocks }
  for (let k = 2; k <= 4; k++) {
    if (reps.length % k || reps.length / k < 2) continue
    if (reps.every((r, i) => sameRep(r, reps[i % k]))) return { kind: 'motif', n: reps.length / k, groups: Array.from({ length: k }, (_, j) => reps.filter((_, i) => i % k === j)) }
  }
  return { kind: 'mixte' }
}

function labelOf(reps: Phase[], shape: Shape, byTime?: boolean): string {
  if (shape.kind === 'simple') return `${reps.length} × ${unitOf(reps, byTime)}`
  if (shape.kind === 'blocs') return shape.groups.map((g) => `${g.length} × ${unitOf(g, byTime)}`).join(' + ')
  if (shape.kind === 'motif') return `${shape.n} × (${shape.groups.map((g) => unitOf(g, byTime)).join(' + ')})`
  if (reps.length <= 8) return `${reps.map((r) => roundDistance(r.meters)).join('-')} m`
  return `${reps.length} fractions`
}

const paceOfAll = (ps: Phase[]) => { const m = ps.filter((p) => p.paceSec > 0); return m.length ? Math.round(sum(m.map((p) => p.seconds)) / (sum(m.map((p) => p.meters)) / 1000)) : 0 }

/** « récup 1'00 », « récup 1'00 / 2'00 », « récup 1 km », « récup 1'30 sur place », « récup 1'30 active à 4:35 ». */
function recLabelOf(recs: Phase[], auto: boolean, repPace: number): string | undefined {
  if (!recs.length) return undefined
  const meters = recs.map((r) => r.meters), secs = recs.map((r) => r.seconds)
  const m = median(meters)
  if (auto && m >= 500 && spread(meters) <= 0.08) return `récup ${fmtDistance(roundDistance(m))}`
  const r5 = (s: number) => Math.round(s / 5) * 5
  const times = spread(secs) <= 0.15 ? [r5(median(secs))] : [...new Set(secs.map(r5))].slice(0, 3)
  const pace = paceOfAll(recs)
  const how = m < 50 ? ' sur place' : pace > 0 && repPace > 0 && pace <= repPace * 1.15 ? ` active à ${fmtPace(pace)}` : ''
  return `récup ${times.map(fmtRec).join(' / ')}${how}`
}

function summaryOf(reps: Phase[], shape: Shape, byTime: boolean | undefined, avgPace: number): string {
  const paces = reps.filter((r) => r.paceSec > 0).map((r) => r.paceSec)
  if (shape.kind === 'blocs' || shape.kind === 'motif') return `Moyennes : ${shape.groups.map((g) => `${unitOf(g, byTime)} en ${fmtPace(paceOfAll(g))}`).join(' · ')} /km`
  if (shape.kind === 'simple' && paces.length >= 6) {
    const k = 3
    const d = Math.round(mean(paces.slice(-k)) - mean(paces.slice(0, k)))
    if (d >= 4) return `Baisse en fin de séance : les ${k} dernières ${d} s/km plus lentes que les ${k} premières`
    if (d <= -4) return `Finie plus vite : les ${k} dernières ${-d} s/km plus rapides que les ${k} premières`
  }
  const dev = Math.round(Math.max(...paces.map((p) => Math.abs(p - avgPace))))
  if (shape.kind === 'simple' && dev <= 5) return `Régulier : ±${dev} s autour de ${fmtPace(avgPace)} /km`
  return `Allure de ${fmtPace(Math.min(...paces))} à ${fmtPace(Math.max(...paces))} /km selon les fractions`
}

// ------------------------------------------------------------------ analyse

/**
 * Groupes de tours d'après des rôles, ou `undefined` si moins de deux fractions. Un seul bloc d'effort : peut-être une récup
 * active en alternance, cherchée dans le plus long bloc d'effort (ou dans toute la sortie si aucun rôle).
 */
function structureOf(laps: ImportedLap[], roles: LapRole[] | undefined): Group[] | undefined {
  const groups = roles ? groupsOf(roles) : []
  if (groups.filter((g) => g.effort).length >= 2) return groups
  const longest = groups.filter((g) => g.effort).sort((a, b) => b.idx.length - a.idx.length)[0]
  const alt = alternating(laps, longest?.idx ?? laps.map((_, i) => i))
  if (!alt) return undefined
  const base: (LapRole | undefined)[] = roles ? [...roles] : laps.map(() => 'recup')
  const altIdx = [...alt.keys()]
  const lo = Math.min(...altIdx), hi = Math.max(...altIdx)
  for (let i = lo; i <= hi; i++) base[i] = alt.get(i) // tours parasites du bloc : rôle du voisin
  return groupsOf(fillTiny(base))
}

/**
 * Structure d'un fractionné à partir des tours, ou `undefined` (pas de tours, sortie régulière, une seule fraction).
 * Tours rapides qui se suivent = une fraction ; tours lents avant la 1re = échauffement, entre deux = récup, après la dernière = retour au calme.
 * `session` : la séance prévue, pour comparer au plan.
 */
export function analyzeIntervals(laps: ImportedLap[] | undefined, session?: Session): IntervalAnalysis | undefined {
  if (!laps || laps.length < 4) return undefined
  const auto = isAutoLap(laps)
  // rôles de la montre d'abord, sinon l'allure ; garder la première lecture qui donne au moins deux fractions
  let fromWatch = false
  let groups: Group[] | undefined
  for (const [watch, roles] of [[true, watchRoles(laps)], [false, inferRoles(laps, auto)]] as const) {
    const g = structureOf(laps, roles)
    if (g) { fromWatch = watch; groups = g; break }
  }
  if (!groups) return undefined

  // un petit bout au début ou à la fin (fin de tour, dernier tour partiel) n'est pas une fraction
  const meters = (g: Group) => sum(g.idx.map((i) => laps[i].meters))
  for (;;) {
    const eff = groups.filter((g) => g.effort)
    if (eff.length < 3) break
    const ref = median(eff.map(meters)) * 0.25
    const edge = [eff[0], eff[eff.length - 1]].find((g) => meters(g) < ref)
    if (!edge) break
    edge.effort = false
  }

  const first = groups.findIndex((g) => g.effort), last = groups.length - 1 - [...groups].reverse().findIndex((g) => g.effort)
  if (first < 0) return undefined
  const reps: Phase[] = [], recoveries: Phase[] = []
  for (let k = first; k <= last; k++) {
    if (groups[k].effort) reps.push(phaseOf('effort', laps, groups[k].idx))
    else { const prev = groups[k - 1]; if (prev && !prev.effort && recoveries.length) { const r = recoveries.pop()!; recoveries.push(phaseOf('recup', laps, [...r.laps, ...groups[k].idx])) } else recoveries.push(phaseOf('recup', laps, groups[k].idx)) }
  }
  if (reps.length < 2) return undefined
  if (!fromWatch && auto) {
    // tour au km : une vraie séance est régulière (même nombre de tours par fraction et par récup) et le cœur monte dans les fractions
    if (new Set(reps.map((r) => r.laps.length)).size > 1 || new Set(recoveries.map((r) => r.laps.length)).size > 1) return undefined
    const hrRep = reps.filter((r) => r.avgHr), hrRec = recoveries.filter((r) => r.avgHr)
    if (hrRep.length && hrRec.length && mean(hrRep.map((r) => r.avgHr!)) <= mean(hrRec.map((r) => r.avgHr!))) return undefined
  }
  const moving = reps.filter((r) => r.paceSec > 0)
  if (!moving.length) return undefined
  const lapsOf = (gs: Group[]) => gs.flatMap((g) => g.idx)
  const before = lapsOf(groups.slice(0, first)), after = lapsOf(groups.slice(last + 1))
  const warmup = before.length ? phaseOf('echauffement', laps, before) : undefined
  const cooldown = after.length ? phaseOf('retour', laps, after) : undefined
  const avgPaceSec = paceOfAll(moving)
  const byTime = session ? plannedReps(session).some((p) => p.seconds && !p.meters) : undefined
  const shape = shapeOf(reps)
  const out: IntervalAnalysis = {
    source: fromWatch ? 'montre' : 'tours',
    warmup: warmup && warmup.meters >= MOVING_M ? warmup : undefined,
    reps, recoveries,
    cooldown: cooldown && cooldown.meters >= MOVING_M ? cooldown : undefined,
    label: labelOf(reps, shape, byTime),
    recLabel: recLabelOf(recoveries, auto, avgPaceSec),
    avgPaceSec,
    fastestSec: Math.min(...moving.map((r) => r.paceSec)),
    slowestSec: Math.max(...moving.map((r) => r.paceSec)),
    summary: summaryOf(moving, shape, byTime, avgPaceSec),
  }
  if (session) out.plan = checkPlan(out, session)
  return out
}
