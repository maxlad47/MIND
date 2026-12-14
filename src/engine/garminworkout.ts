// Séance MIND → séance Garmin (Training API), pour l'envoyer sur la montre. Fonctions pures, sans réseau.
// Règles :
//   - course facile (EF, récup, partie facile de la sortie longue) : JAMAIS d'allure chiffrée (décision du 2026-12-14) ;
//     un plafond de fréquence cardiaque tiré de la FC max (EF : 80 % ; récup : 70 %), sans plancher réel (décision du 2026-12-14 :
//     en facile, plus bas c'est mieux, la montre ne doit pas biper en dessous), sinon aucune cible ;
//   - fractions (VMA, seuil, spécifique, fartlek, partie rapide de la sortie longue) : allure ± PACE_TOLERANCE, comme à l'écran ;
//   - échauffement, récupérations et retour au calme : sans cible, à la sensation ;
//   - côtes et séance test : sans cible (pas d'allure imposée, effort maximal pour le test) ;
//   - séance faite d'étapes (modèle du mode libre) : chaque étape garde son objectif ;
//   - jour de course : rien n'est envoyé.
// La musculation n'est pas envoyée : la spécification Garmin ne donne pas la liste des exercices qu'elle accepte.
import {
  cadenceTarget, hrTarget, MAX_ITEMS, paceTarget, PROVIDER, WINDOW_DAYS,
  type GarminNode, type GarminStep, type GarminWorkout, type Intensity, type WantedWorkout,
} from '../../shared/garmin/training.ts'
import { PACE_TOLERANCE } from './running'
import { isRepeat, zoneBpm } from './runsteps'
import type { RunBlock, RunNode, RunStepDuration, RunStepTarget, Session } from './types'
import { addDays } from './utils'

/** Plafond de fréquence cardiaque des sorties faciles, en % de la FC max (haut de la zone 2 de MIND pour l'EF, voir runs.ts). */
export const EASY_HR_MAX_PCT = { ef: 80, recup: 70 } as const
/**
 * Bas de la fourchette envoyée : Garmin exige un bas et un haut, il n'existe pas de cible « maximum seulement ».
 * 50 % de la FC max, jamais atteint en courant : la montre n'alerte qu'au-dessus du plafond.
 */
export const EASY_HR_FLOOR_PCT = 50
export const EASY_TEXT = 'À l\'aise, en pouvant parler'

export interface WorkoutCtx {
  /** FC max (saisie, déduite des sorties ou estimée) : sert aux fourchettes de FC des sorties faciles et aux zones. */
  maxHr?: number
}

type Target = Pick<GarminStep, 'targetType' | 'targetValueLow' | 'targetValueHigh'>
const OPEN: Target = { targetType: 'OPEN' }
type Duration = Pick<GarminStep, 'durationType' | 'durationValue' | 'durationValueType'>
const time = (sec: number): Duration => ({ durationType: 'TIME', durationValue: Math.round(sec) })
const dist = (m: number): Duration => ({ durationType: 'DISTANCE', durationValue: Math.round(m), durationValueType: 'METER' })
const openDur: Duration = { durationType: 'OPEN' }

function step(intensity: Intensity, d: Duration, t: Target, description?: string): GarminStep {
  return { type: 'WorkoutStep', stepOrder: 0, intensity, ...(description ? { description } : {}), ...d, ...t }
}
const repeat = (times: number, steps: GarminNode[], skipLastRestStep: boolean): GarminNode =>
  ({ type: 'WorkoutRepeatStep', stepOrder: 0, repeatType: 'REPEAT_UNTIL_STEPS_CMPLT', repeatValue: times, skipLastRestStep, steps })

/** Numérote les étapes dans l'ordre de lecture (une répétition, puis ses étapes). */
function number(nodes: GarminNode[], n = { k: 0 }): GarminNode[] {
  for (const x of nodes) { x.stepOrder = ++n.k; if (x.type === 'WorkoutRepeatStep') number(x.steps, n) }
  return nodes
}

/** Cible d'une sortie facile : plafond de FC (sans plancher réel) si la FC max est connue, sinon rien. Jamais d'allure. */
const easyTarget = (s: Session, ctx: WorkoutCtx): Target => {
  if (!ctx.maxHr || ctx.maxHr < 120) return OPEN
  const max = s.kind === 'recup' ? EASY_HR_MAX_PCT.recup : EASY_HR_MAX_PCT.ef
  return hrTarget((EASY_HR_FLOOR_PCT / 100) * ctx.maxHr, (max / 100) * ctx.maxHr)
}
/** Allure cible ± la tolérance affichée dans l'app. */
const paceRange = (paceSec: number): Target => { const p = Math.round(paceSec); return paceTarget(p - PACE_TOLERANCE, p + PACE_TOLERANCE) }

/** Minutes en tête d'une consigne (« 15 min d'allure facile… ») ; absent si la consigne ne commence pas par une durée. */
export function leadingMinutes(text: string | undefined): number | undefined {
  const m = text?.match(/^(\d+)\s*min\b/)
  return m ? Number(m[1]) : undefined
}

const durOfBlock = (b: RunBlock): Duration => (b.meters ? dist(b.meters) : b.seconds ? time(b.seconds) : openDur)

/** Séance générée par MIND (échauffement, blocs, retour au calme). */
function fromBlocks(s: Session, ctx: WorkoutCtx): { nodes: GarminNode[]; usedWarm: boolean; usedCool: boolean } {
  const run = s.run!
  const nodes: GarminNode[] = []
  const warm = run.warmMin ?? leadingMinutes(run.warmup)
  const cool = run.coolMin ?? leadingMinutes(run.cooldown)
  if (warm) nodes.push(step('WARMUP', time(warm * 60), OPEN, run.warmup))
  const noTarget = s.kind === 'test' || s.kind === 'cotes'
  const work = (b: RunBlock): Target => (noTarget || !b.paceSec ? OPEN : paceRange(b.paceSec))
  const workText = (b: RunBlock) => (s.kind === 'test' ? b.label : s.kind === 'cotes' ? 'En côte' : undefined)
  for (const b of run.blocks) {
    if (b.easy) { nodes.push(step('ACTIVE', durOfBlock(b), easyTarget(s, ctx), EASY_TEXT)); continue }
    const rec = b.recSec ? step('RECOVERY', time(b.recSec), OPEN, b.recLabel) : undefined
    if (b.reps && b.reps > 1) {
      nodes.push(repeat(b.reps, [step('INTERVAL', durOfBlock(b), work(b), workText(b)), ...(rec ? [rec] : [])], true))
      continue
    }
    nodes.push(step(b.interval || isQualityKind(s.kind) ? 'INTERVAL' : 'ACTIVE', durOfBlock(b), work(b), workText(b) ?? (b.interval ? undefined : b.label)))
    if (b.interval && rec) nodes.push(rec)
  }
  if (cool) nodes.push(step('COOLDOWN', time(cool * 60), OPEN, run.cooldown))
  return { nodes, usedWarm: !!warm, usedCool: !!cool }
}
const isQualityKind = (k: string) => ['vma', 'seuil', 'specifique', 'fartlek', 'test', 'cotes'].includes(k)

const INTENSITY: Record<string, Intensity> = { echauffement: 'WARMUP', recup: 'RECOVERY', retour: 'COOLDOWN' }
function durOfStep(d: RunStepDuration): Duration {
  return d.type === 'distance' ? dist(d.meters) : d.type === 'temps' ? time(d.seconds) : openDur
}
function targetOfStep(t: RunStepTarget, ctx: WorkoutCtx): Target {
  if (t.type === 'allure') return paceTarget(t.from, t.to)
  if (t.type === 'fc') return hrTarget(t.from, t.to)
  if (t.type === 'cadence') return cadenceTarget(t.from, t.to)
  if (t.type === 'zone' && ctx.maxHr) {
    const z = zoneBpm(t.zone, ctx.maxHr)
    return hrTarget(Math.max(z.from, Math.round(ctx.maxHr / 2)), z.to) // zone 1 : à partir de 50 % (0 n'a pas de sens sur une montre)
  }
  return OPEN
}
/** Séance faite d'étapes (modèle du client) : une étape MIND = une étape Garmin, chaque objectif est gardé. */
function fromSteps(nodes: RunNode[], ctx: WorkoutCtx, inRepeat = false): GarminNode[] {
  return nodes.map((n) => (isRepeat(n)
    ? repeat(Math.max(1, n.times), fromSteps(n.steps, ctx, true), false)
    : step(INTENSITY[n.kind] ?? (inRepeat ? 'INTERVAL' : 'ACTIVE'), durOfStep(n.duration), targetOfStep(n.target, ctx), n.note)))
}

const km = (x: number) => `${String(Math.round(x * 10) / 10).replace('.', ',')} km`

/** Séance Garmin d'une séance MIND ; `null` : rien à envoyer (pas une course, jour de course, course libre sans contenu). */
export function garminWorkoutOf(s: Session, ctx: WorkoutCtx = {}): GarminWorkout | null {
  if (s.sport !== 'course' || s.kind === 'course' || !s.run) return null
  const run = s.run
  let nodes: GarminNode[]
  const notes: string[] = []
  if (run.steps?.length) nodes = fromSteps(run.steps, ctx)
  else {
    const r = fromBlocks(s, ctx)
    nodes = r.nodes
    if (!r.usedWarm && run.warmup) notes.push(run.warmup)
    if (!r.usedCool && run.cooldown) notes.push(run.cooldown)
  }
  if (!nodes.length) return null
  const main = run.blocks.find((b) => !b.easy)
  const detail = run.steps?.length ? undefined : main && main.reps && main.reps > 1 ? main.label : run.totalKm > 0 ? km(run.totalKm) : undefined
  if (s.note) notes.push(s.note)
  const w: GarminWorkout = {
    workoutName: `MIND · ${s.title}${detail ? ` · ${detail}` : ''}`.slice(0, 60),
    sport: 'RUNNING', workoutProvider: PROVIDER, workoutSourceId: s.id, steps: number(nodes),
  }
  if (notes.length) w.description = notes.join(' ').slice(0, 500)
  if (run.estMinutes > 0) w.estimatedDurationInSecs = Math.round(run.estMinutes * 60)
  if (run.totalKm > 0) w.estimatedDistanceInMeters = Math.round(run.totalKm * 1000)
  return w
}

/**
 * Séances à avoir sur la montre : les courses d'aujourd'hui et des 6 jours suivants, prévues (ou déjà faites, gardées jusqu'au
 * nettoyage). Une séance sautée, manquée ou déplacée hors de la fenêtre n'y est plus : le serveur la retire de Garmin.
 */
export function wantedWorkouts(sessions: Session[], today: string, ctx: WorkoutCtx = {}): WantedWorkout[] {
  const last = addDays(today, WINDOW_DAYS - 1)
  const out: WantedWorkout[] = []
  for (const s of [...sessions].sort((a, b) => a.date.localeCompare(b.date))) {
    if (s.sport !== 'course' || !s.date || s.date < today || s.date > last || (s.status !== 'prevue' && s.status !== 'faite')) continue
    const workout = garminWorkoutOf(s, ctx)
    if (workout) out.push({ sessionId: s.id, date: s.date, workout })
  }
  return out.slice(0, MAX_ITEMS)
}
