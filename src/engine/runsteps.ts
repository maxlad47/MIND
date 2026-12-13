// Séance de course en étapes (mode libre) : échauffement, course, récup, retour au calme, et répétitions (2 niveaux au plus).
// Même logique qu'un entraînement de montre Garmin (étape = type + durée + objectif d'intensité ; répétition = groupe × N),
// pour qu'une séance puisse un jour être envoyée telle quelle à la montre.
// Fonctions pures : les opérations sur l'arbre renvoient une copie.

import { PACE_TOLERANCE, paceAt } from './running'
import type { Paces, RunBlock, RunNode, RunPlan, RunRepeat, RunStep, RunStepDuration, RunStepKind, RunStepTarget, RunTemplate, RunTemplateBlock } from './types'
import { fmtPace, repTimeText, uid } from './utils'

export const isRepeat = (n: RunNode): n is RunRepeat => n.kind === 'repetition'

export const STEP_LABEL: Record<RunStepKind, string> = { echauffement: 'Échauffement', course: 'Course', recup: 'Récup', retour: 'Retour au calme' }
export const STEP_KINDS: RunStepKind[] = ['echauffement', 'course', 'recup', 'retour']

/** Profondeur maximale : une répétition peut en contenir une autre, pas plus (ex. 3 × (6 × 400 m)). */
export const MAX_DEPTH = 2

/** Durée proposée quand on crée une étape ou qu'on change de type de durée. */
export function defaultDuration(kind: RunStepKind, type: RunStepDuration['type']): RunStepDuration {
  if (type === 'lap') return { type: 'lap' }
  if (type === 'distance') return { type: 'distance', meters: kind === 'course' ? 1000 : kind === 'recup' ? 200 : 2000 }
  return { type: 'temps', seconds: kind === 'recup' ? 60 : kind === 'course' ? 300 : 600 }
}

/** Objectif proposé quand on change de type d'objectif (le client met ensuite ses propres valeurs). */
export function defaultTarget(type: RunStepTarget['type']): RunStepTarget {
  switch (type) {
    case 'allure': return { type: 'allure', from: 300, to: 310 }
    case 'zone': return { type: 'zone', zone: 2 }
    case 'fc': return { type: 'fc', from: 140, to: 155 }
    case 'cadence': return { type: 'cadence', from: 170, to: 180 }
    default: return { type: 'aucune' }
  }
}

export function newStep(kind: RunStepKind = 'course', duration?: RunStepDuration, target: RunStepTarget = { type: 'aucune' }, note?: string): RunStep {
  return { id: uid('st'), kind, duration: duration ?? defaultDuration(kind, kind === 'course' ? 'distance' : 'temps'), target, ...(note ? { note } : {}) }
}

export function newRepeat(times = 2, steps?: RunNode[]): RunRepeat {
  return { id: uid('rp'), kind: 'repetition', times, steps: steps ?? [newStep('course', { type: 'distance', meters: 400 }), newStep('recup', { type: 'temps', seconds: 60 })] }
}

const minutes = (m: number): RunStepDuration => ({ type: 'temps', seconds: m * 60 })
const meters = (m: number): RunStepDuration => ({ type: 'distance', meters: m })

/** Copie d'un nœud avec de nouveaux identifiants. */
export function cloneNode<T extends RunNode>(n: T): T {
  if (isRepeat(n)) return { ...n, id: uid('rp'), steps: n.steps.map(cloneNode) } as T
  return { ...structuredClone(n), id: uid('st') }
}

// ------------------------------------------------------------------ ancien format (avant les étapes)

/** Allure d'un ancien bloc (référence calculée d'après la VMA, ou allure saisie). */
export function paceSecOf(b: Pick<RunTemplateBlock, 'pace' | 'paceSec'>, paces: Paces): number | undefined {
  if (!b.pace) return undefined
  if (b.pace === 'perso') return b.paceSec
  if (b.pace === 'vma') return paces.vmaPace
  if (b.pace === 'cinq') return paces.cinq ?? paceAt(paces.vma, 0.95)
  return paces[b.pace]
}

/**
 * Étapes d'une séance modèle. Ancien format : échauffement, blocs (répétés ou non, avec leur récup) et retour au calme deviennent des étapes ;
 * une allure de référence (EF, VMA…) devient une fourchette de ±5 s/km, aux allures du moment.
 */
export function stepsOf(rt: RunTemplate, paces: Paces): RunNode[] {
  if (rt.steps) return rt.steps
  const out: RunNode[] = []
  if ((rt.warmupMin ?? 0) > 0) out.push(newStep('echauffement', minutes(rt.warmupMin!)))
  for (const b of rt.blocks ?? []) {
    const p = paceSecOf(b, paces)
    const target: RunStepTarget = p ? { type: 'allure', from: Math.round(p) - PACE_TOLERANCE, to: Math.round(p) + PACE_TOLERANCE } : { type: 'aucune' }
    const run = newStep('course', b.meters ? meters(b.meters) : { type: 'temps', seconds: b.seconds ?? 60 }, target)
    if (b.reps > 1) out.push(newRepeat(b.reps, [run, ...(b.recSec ? [newStep('recup', { type: 'temps', seconds: b.recSec }, { type: 'aucune' }, b.recLabel)] : [])]))
    else out.push(run)
  }
  if ((rt.cooldownMin ?? 0) > 0) out.push(newStep('retour', minutes(rt.cooldownMin!)))
  return out
}

// ------------------------------------------------------------------ opérations sur l'arbre

interface Loc { list: RunNode[]; index: number; /** profondeur de la liste : 0 = la séance, 1 = dans une répétition… */ depth: number; parent?: RunRepeat }

function locate(nodes: RunNode[], id: string, depth = 0, parent?: RunRepeat): Loc | undefined {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (n.id === id) return { list: nodes, index: i, depth, parent }
    if (isRepeat(n)) { const l = locate(n.steps, id, depth + 1, n); if (l) return l }
  }
  return undefined
}

export function findNode(nodes: RunNode[], id: string): RunNode | undefined {
  const l = locate(nodes, id)
  return l ? l.list[l.index] : undefined
}

/** Nombre de niveaux de répétition d'un nœud (étape : 0). */
export const depthOf = (n: RunNode): number => (isRepeat(n) ? 1 + Math.max(0, ...n.steps.map(depthOf)) : 0)
const fits = (n: RunNode, listDepth: number) => listDepth + depthOf(n) <= MAX_DEPTH

/** Retire les répétitions devenues vides. */
function prune(nodes: RunNode[]): RunNode[] {
  return nodes.filter((n) => !isRepeat(n) || (n.steps = prune(n.steps)).length > 0)
}

export function updateNode(nodes: RunNode[], id: string, patch: Partial<RunStep> | Partial<Omit<RunRepeat, 'kind'>>): RunNode[] {
  const next = structuredClone(nodes)
  const l = locate(next, id)
  if (l) l.list[l.index] = { ...l.list[l.index], ...patch } as RunNode
  return next
}

export function removeNode(nodes: RunNode[], id: string): RunNode[] {
  const next = structuredClone(nodes)
  const l = locate(next, id)
  if (l) l.list.splice(l.index, 1)
  return prune(next)
}

/** Copie juste après l'original ; renvoie aussi l'id de la copie. */
export function duplicateNode(nodes: RunNode[], id: string): { nodes: RunNode[]; id?: string } {
  const next = structuredClone(nodes)
  const l = locate(next, id)
  if (!l) return { nodes }
  const copy = cloneNode(l.list[l.index])
  l.list.splice(l.index + 1, 0, copy)
  return { nodes: next, id: copy.id }
}

export function canWrap(nodes: RunNode[], id: string): boolean {
  const l = locate(nodes, id)
  return !!l && l.depth + depthOf(l.list[l.index]) + 1 <= MAX_DEPTH
}

/** Met le nœud dans une nouvelle répétition (× 2). */
export function wrapNode(nodes: RunNode[], id: string): RunNode[] {
  if (!canWrap(nodes, id)) return nodes
  const next = structuredClone(nodes)
  const l = locate(next, id)!
  l.list[l.index] = { id: uid('rp'), kind: 'repetition', times: 2, steps: [l.list[l.index]] }
  return next
}

/** Retire une répétition en gardant ses étapes (une seule fois). */
export function unwrapNode(nodes: RunNode[], id: string): RunNode[] {
  const next = structuredClone(nodes)
  const l = locate(next, id)
  const n = l?.list[l.index]
  if (!l || !n || !isRepeat(n)) return nodes
  l.list.splice(l.index, 1, ...n.steps)
  return next
}

/** Ajoute un nœud à la fin d'une répétition (ou de la séance si `into` est absent), dans la limite des niveaux. */
export function appendNode(nodes: RunNode[], node: RunNode, into?: string): RunNode[] {
  const next = structuredClone(nodes)
  if (!into) return [...next, node]
  const l = locate(next, into)
  const r = l?.list[l.index]
  if (!l || !r || !isRepeat(r) || !fits(node, l.depth + 1)) return nodes
  r.steps.push(node)
  return next
}

/** Remplace la liste d'étapes d'une répétition (ou de la séance) : réordonnancement par glisser-déposer. */
export function replaceList(nodes: RunNode[], parent: string | undefined, list: RunNode[]): RunNode[] {
  return parent ? updateNode(nodes, parent, { steps: list }) : list
}

function moveTarget(nodes: RunNode[], id: string, dir: -1 | 1): 'swap' | 'enter' | 'leave' | null {
  const l = locate(nodes, id)
  if (!l) return null
  const node = l.list[l.index]
  const nb = l.list[l.index + dir]
  if (nb) return isRepeat(nb) && fits(node, l.depth + 1) ? 'enter' : 'swap'
  return l.parent ? 'leave' : null
}

export const canMove = (nodes: RunNode[], id: string, dir: -1 | 1): boolean => moveTarget(nodes, id, dir) !== null

/**
 * Monter / descendre d'un cran. Une étape qui arrive contre une répétition y entre (au bout le plus proche) ;
 * la première (ou la dernière) étape d'une répétition en sort.
 */
export function moveNode(nodes: RunNode[], id: string, dir: -1 | 1): RunNode[] {
  const how = moveTarget(nodes, id, dir)
  if (!how) return nodes
  const next = structuredClone(nodes)
  const l = locate(next, id)!
  const node = l.list[l.index]
  if (how === 'swap') {
    l.list[l.index] = l.list[l.index + dir]
    l.list[l.index + dir] = node
  } else if (how === 'enter') {
    const r = l.list[l.index + dir] as RunRepeat
    l.list.splice(l.index, 1)
    if (dir < 0) r.steps.push(node)
    else r.steps.unshift(node)
  } else {
    l.list.splice(l.index, 1)
    const pl = locate(next, l.parent!.id)!
    pl.list.splice(pl.index + (dir < 0 ? 0 : 1), 0, node)
  }
  return prune(next)
}

// ------------------------------------------------------------------ estimation

/** Mêmes bornes que les zones de l'analyse des sorties (ZONE_UPPER, runs.ts), en % de la FC max. */
const ZONE_PCT = [0, 70, 80, 87, 93, 100]
export const zoneBpm = (zone: number, maxHr: number): { from: number; to: number } => ({ from: Math.round((ZONE_PCT[zone - 1] / 100) * maxHr), to: Math.round((ZONE_PCT[zone] / 100) * maxHr) })

/**
 * Allure estimée d'une étape (s/km) : celle de l'objectif, sinon une allure type d'après la VMA
 * (une course sans allure dans une répétition est un effort : allure 10 km ; seule, c'est un footing : EF).
 */
export function stepPace(s: RunStep, paces: Paces, inRepeat = false): number {
  const t = s.target
  if (t.type === 'allure') return (t.from + t.to) / 2
  if (t.type === 'zone') return [paces.recup, paces.ef, paces.marathon, paces.seuil, paces.vmaPace][t.zone - 1]
  if (s.kind === 'recup') return paces.recup
  return s.kind === 'course' && inRepeat ? paces.dix : paces.ef
}

/** Distance (m) et durée (s) estimées d'une étape ; une étape « jusqu'à Lap » ne compte pas. */
export function stepMeasure(s: RunStep, paces: Paces, inRepeat = false): { meters: number; seconds: number } {
  const p = stepPace(s, paces, inRepeat)
  if (s.duration.type === 'distance') return { meters: s.duration.meters, seconds: (s.duration.meters / 1000) * p }
  if (s.duration.type === 'temps') return { meters: (s.duration.seconds / p) * 1000, seconds: s.duration.seconds }
  return { meters: 0, seconds: 0 }
}

/** Toutes les étapes, répétitions dépliées, dans l'ordre. */
export function unroll(nodes: RunNode[]): RunStep[] {
  return unrollDeep(nodes).map((x) => x.step)
}
function unrollDeep(nodes: RunNode[], inRepeat = false): { step: RunStep; inRepeat: boolean }[] {
  return nodes.flatMap((n) => (isRepeat(n) ? Array.from({ length: Math.max(1, n.times) }, () => unrollDeep(n.steps, true)).flat() : [{ step: n, inRepeat }]))
}

export interface StepsEstimate { km: number; minutes: number; /** étapes « jusqu'à Lap » (hors estimation) */ laps: number; steps: number }
export function estimateSteps(nodes: RunNode[], paces: Paces): StepsEstimate {
  let m = 0, s = 0, laps = 0, steps = 0
  const walk = (list: RunNode[], k: number, inRepeat: boolean) => {
    for (const n of list) {
      if (isRepeat(n)) { walk(n.steps, k * Math.max(1, n.times), true); continue }
      const x = stepMeasure(n, paces, inRepeat)
      m += x.meters * k; s += x.seconds * k; steps += k
      if (n.duration.type === 'lap') laps += k
    }
  }
  walk(nodes, 1, false)
  return { km: Math.round(m / 100) / 10, minutes: Math.round(s / 60), laps, steps }
}

/** Frise de la séance : une barre par étape dépliée (largeur = durée, hauteur = intensité de 0 à 1). */
export function friseOf(nodes: RunNode[], paces: Paces): { kind: RunStepKind; minutes: number; intensity: number }[] {
  const span = paces.ef - paces.vmaPace
  return unrollDeep(nodes).map(({ step: s, inRepeat }) => {
    const t = s.target
    const base = { echauffement: 0.34, course: 0.6, recup: 0.2, retour: 0.28 }[s.kind]
    const intensity = s.kind !== 'course' ? base
      : t.type === 'allure' ? Math.min(1, Math.max(0.3, 0.4 + (0.55 * (paces.ef - stepPace(s, paces))) / (span || 1)))
        : t.type === 'zone' ? [0.3, 0.42, 0.6, 0.78, 0.95][t.zone - 1] : base
    const sec = stepMeasure(s, paces, inRepeat).seconds
    return { kind: s.kind, minutes: sec > 0 ? sec / 60 : 3, intensity }
  })
}

// ------------------------------------------------------------------ textes

/** « 400 m », « 1600 m », « 8 km », « 12,5 km ». */
export function fmtStepDistance(m: number): string {
  return m < 3000 ? `${Math.round(m)} m` : `${String(Math.round(m / 100) / 10).replace('.', ',')} km`
}
/** « 45 s », « 3 min », « 1 min 30 », « 1 h 05 ». */
export function fmtStepTime(sec: number): string {
  const s = Math.round(sec)
  if (s < 60) return `${s} s`
  if (s >= 3600) {
    const min = Math.round(s / 60) // arrondi à la minute AVANT de séparer les heures : 1 h 59 min 30 s → « 2 h 00 », jamais « 1 h 60 »
    return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`
  }
  return s % 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}` : `${s / 60} min`
}

export function durationText(d: RunStepDuration): string {
  return d.type === 'distance' ? fmtStepDistance(d.meters) : d.type === 'temps' ? fmtStepTime(d.seconds) : 'jusqu\'à Lap'
}

/** « 4:13–4:23 », ou « 4:18 » si la fourchette est fermée. */
function paceRange(t: { from: number; to: number }): string {
  const [lo, hi] = [Math.min(t.from, t.to), Math.max(t.from, t.to)]
  return lo === hi ? fmtPace(lo) : `${fmtPace(lo)}–${fmtPace(hi)}`
}

export function targetText(t: RunStepTarget, maxHr?: number): string {
  const range = (a: number, b: number) => (a === b ? `${a}` : `${Math.min(a, b)}–${Math.max(a, b)}`)
  switch (t.type) {
    case 'allure': return `Allure ${paceRange(t)} /km`
    case 'zone': {
      const b = maxHr ? zoneBpm(t.zone, maxHr) : undefined
      return `Zone FC ${t.zone}${b ? ` · ${t.zone === 1 ? `< ${b.to}` : t.zone === 5 ? `> ${b.from}` : `${b.from}–${b.to}`} bpm` : ''}`
    }
    case 'fc': return `FC ${range(t.from, t.to)} bpm`
    case 'cadence': return `Cadence ${range(t.from, t.to)} pas/min`
    default: return 'Pas de cible'
  }
}

/** Temps à faire sur une course de piste (≤ 2000 m) avec une allure cible : « 1'41–1'45 ». */
export function stepTime(s: RunStep): string | undefined {
  if (s.kind !== 'course' || s.duration.type !== 'distance' || s.target.type !== 'allure') return undefined
  return repTimeText(s.duration.meters, s.target.from, s.target.to)
}

/** « 400 m » ou, pour une fraction de piste avec une allure, « 400 m en 1'41–1'45 ». */
const durationWithTime = (s: RunStep): string => {
  const time = stepTime(s)
  return `${durationText(s.duration)}${time ? ` en ${time}` : ''}`
}

/** « Course · 400 m en 1'41–1'45 », « Course · 8 km », « Retour au calme · jusqu'à Lap ». */
export const stepTitle = (s: RunStep): string => `${STEP_LABEL[s.kind]} · ${durationWithTime(s)}`

/**
 * Résumé court du corps de séance : « 6 × 400 m en 1'41–1'45 », « 3 × (1600 m + 1200 m + 800 m + 400 m) », « 8 km ».
 * Les récups ne sont pas citées ; le temps à faire n'est donné que pour une fraction seule (une pyramide resterait illisible).
 */
export function stepsSummary(nodes: RunNode[]): string {
  const part = (n: RunNode, alone = true): string | undefined => {
    if (!isRepeat(n)) return n.kind === 'course' ? (alone ? durationWithTime(n) : durationText(n.duration)) : undefined
    const runs = n.steps.filter((x) => isRepeat(x) || x.kind === 'course')
    const inner = n.steps.map((x) => part(x, alone && runs.length === 1)).filter((x): x is string => !!x)
    if (!inner.length) return undefined
    return `${n.times} × ${inner.length > 1 ? `(${inner.join(' + ')})` : inner[0]}`
  }
  const main = nodes.map((n) => part(n)).filter(Boolean)
  if (main.length) return main.join(' · ')
  return nodes.filter((n): n is RunStep => !isRepeat(n)).map(stepTitle).join(' · ')
}

// ------------------------------------------------------------------ séance prévue

const allurePace = (t: RunStepTarget): number | undefined => (t.type === 'allure' ? Math.round((t.from + t.to) / 2) : undefined)

function blockOf(s: RunStep): RunBlock {
  const paceSec = allurePace(s.target)
  const d = s.duration
  const time = stepTime(s)
  const t = s.target
  return {
    label: time && t.type === 'allure'
      ? `${durationText(d)} en ${time} (${paceRange(t)}/km)`
      : `${durationText(d)}${paceSec ? ` à ${fmtPace(paceSec)}/km` : ''}`,
    ...(d.type === 'distance' ? { meters: d.meters } : d.type === 'temps' ? { seconds: d.seconds } : {}),
    ...(paceSec ? { paceSec } : {}),
  }
}

/** Récup en secondes d'une étape de récup (une récup en distance est estimée). */
const recSeconds = (s: RunStep, paces: Paces) => (s.duration.type === 'temps' ? s.duration.seconds : Math.round(stepMeasure(s, paces).seconds))

/**
 * Version à plat d'une séance en étapes, pour tout ce qui lit encore des blocs (déroulé, comparaison aux tours de la montre, allure cible) :
 *  - « N × (course + récup) » donne un bloc répété (reps, récup) ;
 *  - une répétition plus riche (pyramide, séries) est dépliée : chaque course devient une fraction (`interval`) avec la récup qui la suit ;
 *  - une course seule (footing, tempo) donne un bloc d'un seul tenant.
 */
export function planFromSteps(nodes: RunNode[], paces: Paces): Omit<RunPlan, 'steps'> {
  let a = 0, b = nodes.length
  while (a < b && !isRepeat(nodes[a]) && (nodes[a] as RunStep).kind === 'echauffement') a++
  while (b > a && !isRepeat(nodes[b - 1]) && (nodes[b - 1] as RunStep).kind === 'retour') b--
  const warm = nodes.slice(0, a) as RunStep[]
  const cool = nodes.slice(b) as RunStep[]
  const describe = (list: RunStep[], what: string) => list.map((s) => (s.duration.type === 'lap'
    ? `${what} jusqu'à l'appui sur Lap`
    : `${durationText(s.duration)} ${what === 'Échauffement' ? 'd\'échauffement' : 'de retour au calme'}`) + (s.target.type !== 'aucune' ? ` (${targetText(s.target).toLowerCase()})` : '')).join(', puis ')
  const blocks: RunBlock[] = []
  for (const n of nodes.slice(a, b)) {
    if (!isRepeat(n)) { if (n.kind === 'course') blocks.push(blockOf(n)); continue }
    const flat = n.steps.every((x) => !isRepeat(x)) ? (n.steps as RunStep[]) : []
    const runs = flat.filter((x) => x.kind === 'course')
    if (runs.length === 1 && flat.every((x) => x.kind === 'course' || x.kind === 'recup') && runs[0].duration.type !== 'lap') {
      const recs = flat.filter((x) => x.kind === 'recup')
      const rec = recs.reduce((t, x) => t + recSeconds(x, paces), 0)
      blocks.push({ ...blockOf(runs[0]), ...(n.times > 1 ? { reps: n.times } : {}), ...(n.times > 1 && rec ? { recSec: rec, recLabel: recs[0]?.note ?? 'trot' } : {}) })
      if (n.times > 1) blocks[blocks.length - 1].label = `${n.times} × ${blocks[blocks.length - 1].label}`
      continue
    }
    const all = unroll([n])
    all.forEach((s, i) => {
      if (s.kind !== 'course') return
      let rec = 0, label: string | undefined
      for (let j = i + 1; j < all.length && all[j].kind !== 'course'; j++) if (all[j].kind === 'recup') { rec += recSeconds(all[j], paces); label ??= all[j].note }
      blocks.push({ ...blockOf(s), interval: true, ...(rec ? { recSec: rec, recLabel: label ?? 'trot' } : {}) })
    })
  }
  const est = estimateSteps(nodes, paces)
  return {
    warmup: warm.length ? `${describe(warm, 'Échauffement')}.`.replace(/^./, (c) => c.toUpperCase()) : '',
    blocks,
    cooldown: cool.length ? `${describe(cool, 'Retour au calme')}.`.replace(/^./, (c) => c.toUpperCase()) : '',
    totalKm: est.km, estMinutes: est.minutes,
  }
}
