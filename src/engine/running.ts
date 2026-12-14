// Moteur de course : allures, durée de préparation, phases, volumes, séances détaillées.

import type {
  Level, Paces, Phase, PlanWarning, Questionnaire, RaceDistance, RecentDistance, RunBlock, RunKind, RunPlan, Session,
} from './types'
import { MAX_LONG_RUN_KM, MAX_RUN_VOLUME_JUMP } from './guardrails'
import { clamp, fmtPace, fmtTime, repTimeText, round, uid } from './utils'

/** Tolérance autour d'une allure cible (s/km) : une allure de référence devient une fourchette de ± cette valeur. */
export const PACE_TOLERANCE = 5

export const DIST_KM: Record<RaceDistance | RecentDistance, number> = { '5k': 5, '10k': 10, semi: 21.0975, marathon: 42.195 }
export const DIST_LABEL: Record<RaceDistance, string> = { '5k': '5 km', '10k': '10 km', semi: 'Semi-marathon', marathon: 'Marathon' }

/** Ce que prépare le client : la distance, ou « Garder la forme ». */
export function runGoalLabel(r: Pick<Questionnaire['run'], 'distance' | 'forme'>): string {
  return r.forme ? 'Garder la forme' : DIST_LABEL[r.distance]
}
/** Vrai quand le plan vise une course datée (ni « Garder la forme », ni distance sans date). */
export const hasRaceDate = (r: Pick<Questionnaire['run'], 'forme' | 'raceDate'>): boolean => !r.forme && !!r.raceDate

// ------------------------------------------------------------------ allures

/** Prédiction de Riegel : temps sur une autre distance. */
export function riegel(seconds: number, fromKm: number, toKm: number): number {
  return seconds * Math.pow(toKm / fromKm, 1.06)
}

/** VMA estimée depuis un chrono récent (allure 10 km ≈ 90 % de la VMA). */
export function vmaFromRecent(distance: RecentDistance, seconds: number): number {
  const t10 = riegel(seconds, DIST_KM[distance], 10)
  const speed10 = 10 / (t10 / 3600)
  return Math.round((speed10 / 0.9) * 10) / 10
}

const DEFAULT_VMA: Record<Level, number> = { debutant: 11.5, intermediaire: 13.5, avance: 16 }

/** Secondes par km pour un % de VMA. */
export function paceAt(vma: number, pct: number): number {
  return 3600 / (vma * pct)
}

/** Allure de course pour une distance (allure 5 km : ≈ 95 % de la VMA pour les anciens programmes qui ne l'ont pas). */
export function racePace(p: Paces, d: RaceDistance): number {
  return d === '5k' ? (p.cinq ?? paceAt(p.vma, 0.95)) : d === '10k' ? p.dix : d === 'semi' ? p.semi : p.marathon
}

export function computePaces(vma: number, source: Paces['source']): Paces {
  return {
    vma, source,
    recup: paceAt(vma, 0.625),
    ef: paceAt(vma, 0.7),
    marathon: paceAt(vma, 0.8),
    semi: paceAt(vma, 0.85),
    seuil: paceAt(vma, 0.865),
    dix: paceAt(vma, 0.9),
    cinq: paceAt(vma, 0.95),
    vmaPace: paceAt(vma, 1),
  }
}

export interface Reference { distance: RecentDistance; seconds: number; date: string }

/** Tous les chronos de référence fournis (nouveau format + ancien champ `recent`). */
export function referencesOf(q: Questionnaire['run']): Reference[] {
  const list: Reference[] = [...(q.recents ?? [])]
  if (q.recent && !list.some((r) => r.distance === q.recent!.distance)) list.push(q.recent)
  return list.filter((r) => r.seconds > 0)
}

/** VMA moyenne des chronos fournis, pondérée : un chrono proche de la distance visée compte davantage. */
export function vmaFromReferences(refs: Reference[], target: RaceDistance): number {
  let sum = 0
  let wsum = 0
  for (const r of refs) {
    const w = 1 / (1 + 2 * Math.abs(Math.log(DIST_KM[r.distance] / DIST_KM[target])))
    sum += vmaFromRecent(r.distance, r.seconds) * w
    wsum += w
  }
  return Math.round((sum / wsum) * 10) / 10
}

export function pacesFromQuestionnaire(q: Questionnaire['run']): Paces {
  if (q.vma && q.vma > 6) return computePaces(q.vma, 'vma')
  const refs = referencesOf(q)
  if (refs.length) return computePaces(vmaFromReferences(refs, q.distance), 'chrono')
  return computePaces(DEFAULT_VMA[q.level], 'niveau')
}

/** Chrono prédit pour la distance de course à partir de la VMA actuelle. */
export function predictRaceSeconds(vma: number, distance: RaceDistance): number {
  const t10 = 10 / (vma * 0.9) * 3600
  return riegel(t10, 10, DIST_KM[distance])
}

// ------------------------------------------------------------------ préparation

export const PREP: Record<RaceDistance, { min: number; idealMin: number; idealMax: number }> = {
  '5k': { min: 4, idealMin: 6, idealMax: 8 },
  '10k': { min: 6, idealMin: 8, idealMax: 10 },
  semi: { min: 8, idealMin: 10, idealMax: 12 },
  marathon: { min: 12, idealMin: 16, idealMax: 18 },
}

const TAPER: Record<RaceDistance, (n: number) => number> = {
  '5k': () => 1,
  '10k': () => 1,
  semi: (n) => (n >= 10 ? 2 : 1),
  marathon: (n) => (n >= 14 ? 3 : 2),
}

export type StartMode = 'direct' | 'progressif'

/** Avis de MIND : reprise ou débutant → démarrage progressif ; coureur régulier → démarrage direct. */
export function recommendedStartMode(q: Questionnaire['run']): StartMode {
  return q.level === 'debutant' || (q.weeklyKm || 0) < 15 || (q.longestKm || 0) < 8 ? 'progressif' : 'direct'
}
export function startModeOf(q: Questionnaire['run']): StartMode {
  return q.startMode ?? recommendedStartMode(q)
}

/**
 * Démarrage progressif : nombre de semaines d'introduction (endurance d'abord, puis côtes / fartlek) et, parmi elles,
 * nombre de semaines sans aucune séance de qualité. Toujours 0 en démarrage direct.
 */
export function leadIn(q: Questionnaire['run'], weeks: number): { weeks: number; noQuality: number } {
  if (startModeOf(q) !== 'progressif') return { weeks: 0, noQuality: 0 }
  const taper = Math.min(TAPER[q.distance](weeks), Math.max(1, weeks - 1))
  const wanted = q.level === 'debutant' || (q.weeklyKm || 0) < 15 ? 6 : 4
  const n = Math.max(0, Math.min(wanted, Math.floor((weeks - taper) / 3)))
  return { weeks: n, noQuality: n >= 6 ? 3 : n >= 3 ? 2 : n >= 1 ? 1 : 0 }
}

/** Découpe N semaines en phases Base → Développement → Spécifique → Affûtage (`leadInWeeks` : Base minimale du démarrage progressif). */
export function phasePlan(distance: RaceDistance, weeks: number, leadInWeeks = 0): Phase[] {
  const p = PREP[distance]
  const taper = Math.min(TAPER[distance](weeks), Math.max(1, weeks - 1))
  const base = Math.min(Math.max(weeks > p.idealMax ? weeks - p.idealMax : 0, leadInWeeks), Math.max(0, weeks - taper - 2))
  const core = weeks - base - taper
  const dev = Math.round(core * 0.5)
  const spec = core - dev
  return [
    ...Array<Phase>(base).fill('Base'),
    ...Array<Phase>(dev).fill('Développement'),
    ...Array<Phase>(Math.max(0, spec)).fill('Spécifique'),
    ...Array<Phase>(taper).fill('Affûtage'),
  ].slice(0, weeks)
}

export type Verdict = 'realiste' | 'ambitieux' | 'irrealiste'

export interface Assessment {
  predicted: number // chrono prédit aujourd'hui (s)
  gain: number // gain demandé, en fraction du chrono prédit (négatif = objectif plus lent que la prédiction)
  allowed: number // gain jugé réaliste sur la durée de préparation
  verdict: Verdict
  realistic: number // chrono réaliste proposé
  basis: Paces['source']
  basisText: string
}

/** Marge de progression jugée réaliste : 1,5 % + 0,4 % par semaine de préparation, entre 2 et 8 %. */
export function allowedGain(weeks: number): number {
  return clamp(0.015 + weeks * 0.004, 0.02, 0.08)
}

export function basisText(q: Questionnaire['run'], paces: Paces): string {
  if (paces.source === 'vma') return `ta VMA de ${String(paces.vma).replace('.', ',')} km/h`
  if (paces.source === 'chrono') {
    const refs = referencesOf(q)
    const names: Record<RecentDistance, string> = { '5k': '5 km', '10k': '10 km', semi: 'semi', marathon: 'marathon' }
    return `${refs.length > 1 ? 'tes chronos' : 'ton chrono'} (${refs.map((r) => `${names[r.distance]} en ${fmtTime(r.seconds)}`).join(', ')})`
  }
  return 'ton niveau déclaré (aucun chrono ni VMA renseigné : estimation peu fiable)'
}

/** Compare le chrono visé au chrono prédit. Méthode : VMA → allure 10 km ≈ 90 % de la VMA → Riegel pour les autres distances. */
export function assessTarget(q: Questionnaire['run'], weeks: number, paces: Paces): Assessment | null {
  if (!q.targetSeconds) return null
  const predicted = predictRaceSeconds(paces.vma, q.distance)
  const gain = (predicted - q.targetSeconds) / predicted
  const allowed = allowedGain(weeks)
  const verdict: Verdict = gain <= allowed ? 'realiste' : gain <= allowed * 1.4 ? 'ambitieux' : 'irrealiste'
  return {
    predicted, gain, allowed, verdict, realistic: Math.round(predicted * (1 - allowed * 0.85)),
    basis: paces.source, basisText: basisText(q, paces),
  }
}

export function prepWarnings(q: Questionnaire['run'], weeks: number, paces: Paces): PlanWarning[] {
  const p = PREP[q.distance]
  const out: PlanWarning[] = []
  if (weeks < p.min) {
    out.push({
      code: 'prepa_trop_courte',
      message: `Seulement ${weeks} semaine${weeks > 1 ? 's' : ''} de préparation : il en faut au moins ${p.min} pour ${DIST_LABEL[q.distance].toLowerCase()}.`,
      suggestion: 'Passer en objectif « Finir » ou repousser la date de la course.',
    })
  } else if (weeks > p.idealMax) {
    out.push({
      code: 'prepa_longue',
      message: `${weeks} semaines avant la course : une phase de base est ajoutée avant le plan spécifique.`,
    })
  }
  if (q.objective === 'chrono' && q.targetSeconds) {
    const a = assessTarget(q, weeks, paces)!
    const pct = (a.gain * 100).toFixed(1).replace('.', ',')
    if (a.basis === 'niveau') {
      out.push({
        code: 'chrono_a_confirmer',
        message: `Objectif ${fmtTime(q.targetSeconds)} : sans chrono ni VMA, impossible de juger s'il est réaliste.`,
        suggestion: 'La séance test de la semaine 1 calculera tes vraies allures. Pour une estimation dès maintenant, renseigne un chrono récent (5 km, 10 km…).',
      })
    } else if (a.verdict !== 'realiste') {
      out.push({
        code: 'chrono_irrealiste',
        message: `Objectif ${fmtTime(q.targetSeconds)} ${a.verdict === 'ambitieux' ? 'ambitieux mais jouable' : 'très ambitieux'} : d'après ${a.basisText}, ton niveau actuel prédit ${fmtTime(a.predicted)}. Il faudrait gagner ${pct} % en ${weeks} semaines (marge réaliste : ${(a.allowed * 100).toFixed(1).replace('.', ',')} %).`,
        suggestion: `Un chrono réaliste serait autour de ${fmtTime(a.realistic)}. Tu gardes le dernier mot.`,
      })
    }
  }
  return out
}

// ------------------------------------------------------------------ volumes

const PEAK_KM: Record<RaceDistance, Record<Level, number>> = {
  '5k': { debutant: 25, intermediaire: 35, avance: 48 },
  '10k': { debutant: 30, intermediaire: 40, avance: 55 },
  semi: { debutant: 38, intermediaire: 50, avance: 65 },
  marathon: { debutant: 50, intermediaire: 62, avance: 80 },
}
const FREQ_FACTOR: Record<number, number> = { 2: 0.6, 3: 0.8, 4: 1, 5: 1.1, 6: 1.2 }
const TAPER_FACTORS: Record<RaceDistance, number[]> = {
  '5k': [0.75], '10k': [0.7], semi: [0.75, 0.55], marathon: [0.75, 0.6, 0.4],
}

export interface WeekVolume { week: number; phase: Phase; light: boolean; km: number; longKm: number }

export function peakKm(distance: RaceDistance, level: Level, sessions: number, priorityFactor = 1): number {
  return PEAK_KM[distance][level] * (FREQ_FACTOR[clamp(sessions, 2, 6)] ?? 1) * priorityFactor
}

export function longRunCap(distance: RaceDistance, level: Level, efPace: number): number {
  const byDist = level === 'debutant' && distance !== 'marathon'
    ? Math.min(MAX_LONG_RUN_KM[distance], distance === '5k' ? 12 : distance === '10k' ? 14 : 18)
    : level === 'debutant' ? 30 : MAX_LONG_RUN_KM[distance]
  const byTime = (180 * 60) / efPace // jamais plus de ~3 h
  return Math.min(byDist, byTime)
}

/** Km minimum par sortie pour qu'une séance ait du sens : sous ce seuil, on réduit le nombre de sorties de la semaine. */
export const MIN_KM_PER_SESSION = 5.5

/** Nombre de sorties d'une semaine : `maxSessions` est un plafond, atteint seulement quand le volume le permet. */
export function sessionsForVolume(maxSessions: number, km: number): number {
  return clamp(Math.floor(km / MIN_KM_PER_SESSION), 2, Math.max(2, maxSessions))
}

export interface VolumeOutlook {
  /** volume de départ (km/sem) */
  from: number
  /** pic visé (km/sem) */
  target: number
  /** pic réellement atteignable en respectant la hausse maximale par semaine */
  reachable: number
  /** nombre de semaines de charge (hors semaines allégées et affûtage) */
  loadedWeeks: number
  /** hausse par semaine de charge (1,05 = +5 %) */
  rate: number
  /** true si le pic visé est utilisable tel quel */
  ok: boolean
  /** true si le client a fixé lui-même son pic */
  explicit: boolean
}

/** Pic visé : celui demandé par le client, sinon la valeur par défaut selon distance, niveau et nombre de sorties. */
export function targetPeakKm(q: Questionnaire['run'], runSessions: number, priorityFactor = 1): number {
  return q.peakKm && q.peakKm > 0 ? q.peakKm : peakKm(q.distance, q.level, runSessions, priorityFactor)
}

/**
 * Montée en volume : du volume actuel au pic visé, répartie sur toutes les semaines de charge (hausse régulière,
 * jamais plus de +10 % par semaine). Le pic tombe sur la dernière semaine de charge, juste avant l'affûtage.
 */
export function volumeOutlook(
  q: Questionnaire['run'], phases: Phase[], runSessions: number, priorityFactor = 1,
): VolumeOutlook {
  const explicit = !!(q.peakKm && q.peakKm > 0)
  const peak = targetPeakKm(q, runSessions, priorityFactor)
  const start = Math.max(q.weeklyKm || 0, Math.min(runSessions, 3) * 4, 8)
  const from = explicit ? start : Math.min(start, peak)
  let loaded = 0
  let count = 0
  phases.forEach((ph, i) => {
    if (ph === 'Affûtage') return
    const light = (count + 1) % 4 === 0 && i > 0
    count += 1
    if (!light) loaded += 1
  })
  // sans pic fixé par le client, MIND recommande le pic par défaut, plafonné à ce que la montée progressive permet
  const reachCap = from * Math.pow(MAX_RUN_VOLUME_JUMP, Math.max(0, loaded - 1))
  const target = explicit ? Math.max(peak, start) : Math.max(from, Math.min(peak, reachCap))
  const wanted = loaded > 1 && target > from ? Math.pow(target / from, 1 / (loaded - 1)) : 1
  const rate = clamp(wanted, 1, MAX_RUN_VOLUME_JUMP)
  const reachable = Math.min(target, from * Math.pow(rate, Math.max(0, loaded - 1)))
  return { from, target, reachable, loadedWeeks: loaded, rate, ok: reachable >= target - 0.5, explicit }
}

export function weeklyVolumes(
  q: Questionnaire['run'], phases: Phase[], runSessions: number, paces: Paces, priorityFactor = 1,
): WeekVolume[] {
  const n = phases.length
  const outlook = volumeOutlook(q, phases, runSessions, priorityFactor)
  const cap = longRunCap(q.distance, q.level, paces.ef)
  const taperF = TAPER_FACTORS[q.distance]
  const out: WeekVolume[] = []
  let lastLoaded = outlook.from
  let lastLong = Math.min(Math.max(q.longestKm || 0, outlook.from * 0.3), cap)
  let loadedCount = 0 // semaines de charge déjà posées
  let weekCount = 0 // semaines hors affûtage déjà posées
  let peakReached = lastLoaded
  const taperStart = phases.findIndex((p) => p === 'Affûtage')
  const share = runSessions === 2 ? 0.55 : runSessions === 3 ? 0.42 : 0.34

  for (let i = 0; i < n; i++) {
    const phase = phases[i]
    if (phase === 'Affûtage') {
      const idx = i - taperStart
      const f = taperF[Math.min(idx, taperF.length - 1)]
      const km = peakReached * f
      out.push({ week: i + 1, phase, light: true, km, longKm: Math.min(km * share, lastLong * (idx === 0 ? 0.8 : 0.5)) })
      continue
    }
    // une semaine allégée toutes les 4 semaines (3 semaines de charge + 1 allégée)
    const light = (weekCount + 1) % 4 === 0 && i > 0
    weekCount += 1
    if (light) {
      const km = lastLoaded * 0.75
      out.push({ week: i + 1, phase, light: true, km, longKm: Math.min(lastLong * 0.75, km * (share + 0.08)) })
      continue
    }
    const km = Math.min(outlook.target, outlook.from * Math.pow(outlook.rate, loadedCount))
    // part de la sortie longue dans la semaine : modeste au début, elle grandit avec la préparation (4 sorties et +)
    const prog = outlook.loadedWeeks > 1 ? Math.min(1, loadedCount / (outlook.loadedWeeks - 1)) : 1
    const [lo, hi] = q.distance === 'marathon' ? [0.4, 0.5] : q.distance === 'semi' ? [0.38, 0.46] : q.distance === '5k' ? [0.32, 0.38] : [0.36, 0.42]
    const maxRatio = runSessions >= 4 ? lo + (hi - lo) * prog : Math.max(share + 0.08, hi)
    const idealLong = Math.min(cap, lastLong + 2)
    const longKm = Math.min(idealLong, km * maxRatio, cap)
    lastLoaded = km
    lastLong = Math.max(lastLong, longKm)
    peakReached = Math.max(peakReached, km)
    loadedCount += 1
    out.push({ week: i + 1, phase, light: false, km, longKm })
  }
  return out
}

// ------------------------------------------------------------------ séances

const KIND_LABEL: Record<RunKind, string> = {
  ef: 'Endurance fondamentale', longue: 'Sortie longue', vma: 'Fractionné VMA', seuil: 'Séance au seuil',
  specifique: 'Allure spécifique', cotes: 'Côtes', fartlek: 'Fartlek', recup: 'Footing de récupération',
  test: 'Séance test', course: 'Jour de course',
}
export function runKindLabel(k: string): string {
  return KIND_LABEL[k as RunKind] ?? k
}

export function isQuality(kind: string): boolean {
  return ['vma', 'seuil', 'specifique', 'cotes', 'fartlek', 'test'].includes(kind)
}

function recFor(meters: number): number {
  return meters <= 400 ? 60 : meters <= 600 ? 75 : meters <= 800 ? 90 : 120
}

export function blockMinutes(b: RunBlock): number {
  const reps = b.reps ?? 1
  const work = b.seconds ?? ((b.meters ?? 0) / 1000) * (b.paceSec ?? 360)
  return (work * reps + (b.recSec ?? 0) * Math.max(0, reps - 1)) / 60
}
export function planMinutes(warmMin: number, blocks: RunBlock[], coolMin: number): number {
  return Math.round(warmMin + coolMin + blocks.reduce((a, b) => a + blockMinutes(b), 0))
}

const km1 = (x: number) => Math.round(x * 10) / 10
/** Distances prescrites au km entier (4,7 → 5 km, 4,3 → 4 km) : un plan de coach ne donne pas de décimales. */
export const kmRound = (x: number) => Math.max(1, Math.round(x))
/** Bloc d'un seul tenant en distance (footing, partie d'une sortie longue), par opposition aux répétitions. */
const continuous = (b: RunBlock) => !!b.meters && !(b.reps && b.reps > 1) && !b.interval

/**
 * Arrondit au km entier une sortie prévue : footing et sortie longue (chaque partie, total = somme), estimation du total
 * pour les séances fractionnées. Renvoie vrai si quelque chose a changé.
 */
export function roundRunPlan(run: RunPlan): boolean {
  if (!(run.totalKm > 0)) return false
  const before = JSON.stringify(run)
  // séance en étapes (modèle du client) : ses distances restent les siennes, seul le total estimé est arrondi
  if (run.steps) { run.totalKm = kmRound(run.totalKm); return JSON.stringify(run) !== before }
  const cont = run.blocks.filter(continuous)
  if (cont.length && cont.length === run.blocks.length) {
    const total = kmRound(cont.reduce((a, b) => a + b.meters!, 0) / 1000)
    let rest = total
    for (const b of cont.slice(1)) { const k = kmRound(b.meters! / 1000); b.meters = k * 1000; rest -= k }
    cont[0].meters = Math.max(1, rest) * 1000
    run.totalKm = cont.reduce((a, b) => a + b.meters!, 0) / 1000
    run.estMinutes = planMinutes(0, run.blocks, 0)
  } else run.totalKm = kmRound(run.totalKm)
  return JSON.stringify(run) !== before
}

/** Libellés des blocs faciles des plans générés avant le repère `easy`. */
const EASY_LABELS = ['Endurance fondamentale', 'Footing très souple', 'Sortie longue à allure facile', 'Facile', 'Footing']

/**
 * Plans générés avant la course à la sensation : marque les blocs faciles et retire l'allure chiffrée de l'échauffement.
 * Renvoie vrai si quelque chose a changé.
 */
export function markEasyBlocks(run: RunPlan): boolean {
  if (run.steps) return false
  let changed = false
  for (const b of run.blocks) if (b.easy === undefined && !(b.reps && b.reps > 1) && EASY_LABELS.includes(b.label)) { b.easy = true; changed = true }
  const warmup = run.warmup.replace(/^(\d+ min d'allure facile) \(\d+:\d{2}\/km\)/, '$1')
  if (warmup !== run.warmup) { run.warmup = warmup; changed = true }
  return changed
}

/** Allège ou alourdit une sortie prévue (facteur) en gardant des distances rondes et des répétitions entières. */
export function scaleRun(run: RunPlan, f: number): void {
  delete run.steps // les étapes du modèle ne correspondent plus : la séance s'affiche d'après ses blocs
  for (const b of run.blocks) {
    if (b.reps && b.reps > 1) {
      const r = Math.max(2, Math.round(b.reps * f))
      if (r !== b.reps) { b.reps = r; b.label = b.label.replace(/^\d+ ×/, `${r} ×`) }
    } else if (b.meters) b.meters = Math.round(b.meters * f)
    else if (b.seconds) b.seconds = Math.round(b.seconds * f)
  }
  run.totalKm *= f
  run.estMinutes = Math.round(run.estMinutes * f)
  roundRunPlan(run)
}

function easyPlan(kmIn: number, pace: number, label = 'Footing'): RunPlan {
  const km = kmRound(kmIn)
  const blocks: RunBlock[] = [{ label, meters: Math.round(km * 1000), paceSec: pace, easy: true }]
  return {
    warmup: 'Démarre en douceur, les 5 premières minutes très tranquilles.',
    blocks, cooldown: 'Marche 3 minutes et étire-toi.', totalKm: km1(km),
    estMinutes: planMinutes(0, blocks, 0),
  }
}

export interface QualityCtx {
  distance: RaceDistance
  level: Level
  paces: Paces
  phase: Phase
  /** semaine dans la phase (0 = première) */
  idx: number
  km: number
  light: boolean
  maxMinutes: number
}

const QUALITY_WARM = 15
const QUALITY_COOL = 10

function qualityPlan(kind: RunKind, c: QualityCtx, totalKm: number): RunPlan {
  const p = c.paces
  let blocks: RunBlock[] = []
  let kmBody = 0
  const ctrl = (c.light ? 0.75 : 1)
  if (kind === 'vma') {
    const bodyKm = clamp(totalKm * 0.3, 2.4, 7) * ctrl
    const repM = [400, 600, 800, 1000][Math.min(3, Math.floor(c.idx / 1.5))]
    const reps = clamp(Math.round((bodyKm * 1000) / repM), 4, 14)
    const pace = repM >= 800 ? paceAt(p.vma, 0.97) : p.vmaPace
    blocks = [{ label: `${reps} × ${repM} m`, meters: repM, reps, paceSec: pace, recSec: recFor(repM), recLabel: 'trot' }]
    kmBody = (reps * repM) / 1000
  } else if (kind === 'seuil') {
    const total = clamp(14 + c.idx * 2.5, 14, c.distance === '5k' ? 24 : c.distance === '10k' ? 28 : 36) * ctrl // minutes au seuil
    const nb = total <= 20 ? 2 : total <= 30 ? 3 : 4
    const each = Math.round(total / nb)
    blocks = [{ label: `${nb} × ${each} min`, seconds: each * 60, reps: nb, paceSec: p.seuil, recSec: 120, recLabel: 'trot' }]
    kmBody = ((each * 60 * nb) / p.seuil)
  } else if (kind === 'specifique') {
    const target = racePace(p, c.distance)
    const shareKm = c.distance === '5k' ? 0.16 : c.distance === '10k' ? 0.2 : c.distance === 'semi' ? 0.28 : 0.32
    const capKm = c.distance === '5k' ? 5 : c.distance === '10k' ? 7 : c.distance === 'semi' ? 12 : 16
    const body = clamp(totalKm * shareKm * (1 + c.idx * 0.08), c.distance === '5k' ? 2.4 : 3, capKm) * ctrl
    const rep = c.distance === '5k' ? 600 : c.distance === '10k' ? 1000 : c.distance === 'semi' ? 2000 : 3000
    const reps = Math.max(2, Math.round((body * 1000) / rep))
    blocks = [{ label: rep < 1000 ? `${reps} × ${rep} m` : `${reps} × ${rep / 1000} km`, meters: rep, reps, paceSec: target, recSec: rep < 1000 ? 75 : 90, recLabel: 'trot' }]
    kmBody = (reps * rep) / 1000
  } else if (kind === 'cotes') {
    const reps = clamp(6 + c.idx, 6, 12)
    blocks = [{ label: `${reps} × 30 s en côte`, seconds: 30, reps, recSec: 90, recLabel: 'descente en trottinant' }]
    kmBody = reps * 0.12
  } else if (kind === 'fartlek') {
    const reps = clamp(8 + c.idx, 8, 14)
    blocks = [{ label: `${reps} × 1 min rapide / 1 min lent`, seconds: 60, reps, paceSec: paceAt(p.vma, 0.95), recSec: 60, recLabel: 'lent' }]
    kmBody = (reps * 2) / 60 * (3600 / p.ef) / 1000 * 1
  }
  // échauffement / retour au calme raccourcis sur les séances de 45 min
  const warm = c.maxMinutes <= 45 ? 10 : QUALITY_WARM
  const cool = c.maxMinutes <= 45 ? 5 : QUALITY_COOL
  const b0 = blocks[0]
  const label = () =>
    kind === 'vma' ? `${b0.reps} × ${b0.meters} m`
      : kind === 'seuil' ? `${b0.reps} × ${Math.round(b0.seconds! / 60)} min`
        : kind === 'specifique' ? (b0.meters! < 1000 ? `${b0.reps} × ${b0.meters} m` : `${b0.reps} × ${String(b0.meters! / 1000).replace('.', ',')} km`)
          : kind === 'cotes' ? `${b0.reps} × 30 s en côte` : `${b0.reps} × 1 min rapide / 1 min lent`
  // la séance doit tenir dans la durée max : d'abord moins de répétitions, puis des blocs plus courts
  let g = 0
  while (planMinutes(warm, blocks, cool) > c.maxMinutes && g++ < 60) {
    if ((b0.reps ?? 1) > 3) b0.reps = b0.reps! - 1
    else if (kind === 'seuil' && b0.seconds! > 300) b0.seconds = b0.seconds! - 60
    else if ((kind === 'vma' || kind === 'specifique') && b0.meters! > 400) b0.meters = b0.meters! - (kind === 'vma' || b0.meters! < 1000 ? 200 : 500)
    else if ((b0.reps ?? 1) > 2) b0.reps = b0.reps! - 1
    else break
  }
  b0.label = label()
  void kmBody
  const reps = b0.reps ?? 1
  const work = b0.meters ? (reps * b0.meters) / 1000 : kind === 'cotes' ? reps * 0.12 : (reps * (b0.seconds ?? 0)) / (b0.paceSec ?? p.ef)
  const recovery = ((b0.recSec ?? 0) * Math.max(0, reps - 1)) / (p.ef * 1.15)
  const total = kmRound(((warm + cool) * 60) / p.ef + work + recovery)
  return {
    warmup: `${warm} min d'allure facile, puis 3 accélérations de 20 secondes.`,
    blocks, cooldown: `${cool} min de retour au calme très facile.`,
    totalKm: total, estMinutes: planMinutes(warm, blocks, cool), warmMin: warm, coolMin: cool,
  }
}

function qualityKindsFor(phase: Phase, slot: 1 | 2, level: Level, weekInPhase: number, forme = false): RunKind {
  // « Garder la forme » : une seule séance rythmée, qui varie d'une semaine à l'autre
  if (forme) return (['fartlek', 'cotes', 'seuil'] as RunKind[])[weekInPhase % 3]
  if (phase === 'Base') return slot === 1 ? (weekInPhase % 2 === 0 ? 'fartlek' : 'cotes') : 'cotes'
  if (phase === 'Développement') return slot === 1 ? 'vma' : 'seuil'
  if (phase === 'Spécifique') return slot === 1 ? 'specifique' : level === 'avance' && weekInPhase % 2 === 1 ? 'vma' : 'seuil'
  return 'specifique'
}

export interface RunWeekCtx {
  distance: RaceDistance
  level: Level
  paces: Paces
  phase: Phase
  weekInPhase: number
  volume: WeekVolume
  sessions: number
  maxMinutes: number
  withTest: boolean
  /** semaine où la séance test remplace la première séance de qualité */
  isFirstWeek: boolean
  /** nombre maximum de séances de qualité cette semaine (0 = que de l'endurance) ; 2 par défaut */
  maxQuality?: number
  /** « Garder la forme » : pas de course visée, une seule séance rythmée variée */
  forme?: boolean
}

export function buildRunWeek(c: RunWeekCtx): Session[] {
  const { sessions: n, paces, phase, volume } = c
  const km = volume.km
  const slots: string[] = []
  // une seconde séance de qualité n'arrive qu'avec un volume qui la supporte (≥ 40 km/sem)
  const wantQ2 = n >= 4 && !(c.level === 'debutant' && n < 5) && phase !== 'Affûtage' && !volume.light && km >= 40 && (c.maxQuality ?? 2) >= 2
  if (n <= 2) slots.push('qual1', 'longue')
  else if (n === 3) slots.push('ef', 'qual1', 'longue')
  else if (n === 4) slots.push('ef', 'qual1', wantQ2 ? 'qual2' : 'ef', 'longue')
  else if (n === 5) slots.push('recup', 'qual1', 'ef', wantQ2 ? 'qual2' : 'ef', 'longue')
  else slots.push('recup', 'qual1', 'ef', wantQ2 ? 'qual2' : 'ef', 'ef', 'longue')

  if ((c.maxQuality ?? 2) < 1) for (let i = 0; i < slots.length; i++) if (slots[i] === 'qual1') slots[i] = 'ef'
  const cap = (min: number) => (min * 60) / paces.ef
  const longCapKm = phase === 'Affûtage' ? Infinity : cap(c.distance === '5k' || c.distance === '10k' || c.forme ? Math.max(c.maxMinutes, 90) : 180)
  const weights: number[] = slots.map((x) => (x === 'longue' ? 0 : x === 'recup' ? 0.6 : x.startsWith('qual') ? 1.15 : 1))
  const restKm = Math.max(0, km - volume.longKm)
  const wsum = weights.reduce((a, b) => a + b, 0) || 1

  const longPlan = (lkIn: number): RunPlan => {
    const lk = Math.min(kmRound(lkIn), Number.isFinite(longCapKm) ? Math.max(1, Math.floor(longCapKm)) : Infinity)
    const specPhase = phase === 'Spécifique' && (c.distance === 'marathon' || c.distance === 'semi') && !volume.light && c.weekInPhase >= 1
    if (specPhase) {
      const fast = Math.round(clamp(lk * 0.35, 4, c.distance === 'marathon' ? 14 : 8))
      const target = c.distance === 'marathon' ? paces.marathon : paces.semi
      const blocks: RunBlock[] = [
        { label: 'Facile', meters: Math.round((lk - fast) * 1000), paceSec: paces.ef, easy: true },
        { label: `Allure ${c.distance === 'marathon' ? 'marathon' : 'semi'}`, meters: Math.round(fast * 1000), paceSec: target },
      ]
      return { warmup: 'Les premiers kilomètres très faciles.', blocks, cooldown: 'Fin en marchant 5 minutes, hydrate-toi bien.', totalKm: km1(lk), estMinutes: planMinutes(0, blocks, 0) }
    }
    return easyPlan(lk, paces.ef + 5, 'Sortie longue à allure facile')
  }
  const easyFor = (kind: 'ef' | 'recup', kmWanted: number): RunPlan => {
    const pace = kind === 'recup' ? paces.recup : paces.ef
    let k = Math.max(3, kmRound(kmWanted))
    const probe = easyPlan(k, pace)
    if (probe.estMinutes > c.maxMinutes) k = Math.max(3, Math.floor(k * (c.maxMinutes / probe.estMinutes)))
    return easyPlan(k, pace, kind === 'recup' ? 'Footing très souple' : 'Endurance fondamentale')
  }

  // 1) sorties dont la distance dépend de leur structure : sortie longue et séances de qualité
  const plans: { kind: RunKind; plan: RunPlan | null }[] = []
  let q = 0
  slots.forEach((slot, i) => {
    const share = (restKm * weights[i]) / wsum
    if (slot === 'longue') plans.push({ kind: 'longue', plan: longPlan(volume.longKm) })
    else if (slot.startsWith('qual')) {
      q += 1
      let qk = qualityKindsFor(phase, q === 1 ? 1 : 2, c.level, c.weekInPhase, c.forme)
      if (c.withTest && c.isFirstWeek && q === 1) qk = 'test'
      if (qk === 'test') {
        const blocks: RunBlock[] = [{ label: 'Test 6 minutes : cours le plus loin possible, allure régulière', seconds: 360, paceSec: paces.vmaPace }]
        plans.push({ kind: 'test', plan: { warmup: '15 min d\'allure facile, 3 accélérations. Relève ensuite la distance parcourue pendant 6 minutes.', blocks, cooldown: '10 min de trot très lent.', totalKm: 5, estMinutes: 35, warmMin: 15, coolMin: 10 } })
      } else {
        plans.push({ kind: qk, plan: qualityPlan(qk, { distance: c.distance, level: c.level, paces, phase, idx: c.weekInPhase, km, light: volume.light, maxMinutes: c.maxMinutes }, share) })
      }
    } else plans.push({ kind: slot as 'ef' | 'recup', plan: null })
  })

  // 2) les sorties faciles complètent le volume visé (échauffements et retours au calme inclus)
  const fixedKm = plans.reduce((a, p) => a + (p.plan?.totalKm ?? 0), 0)
  const easy = plans.filter((p) => !p.plan)
  const easyW = easy.map((p) => (p.kind === 'recup' ? 0.6 : 1))
  const easyWsum = easyW.reduce((a, b) => a + b, 0) || 1
  const pool = Math.max(0, km - fixedKm)
  easy.forEach((p, i) => { p.plan = easyFor(p.kind as 'ef' | 'recup', (pool * easyW[i]) / easyWsum) })

  // 2 bis) semaine à 2 sorties (ou séance test) : la sortie longue absorbe le déficit de volume (+30 % max)
  if (phase !== 'Affûtage' && !easy.length) {
    const longP = plans.find((p) => p.kind === 'longue')!
    const total = plans.reduce((a, p) => a + p.plan!.totalKm, 0)
    if (total < km - 0.5) longP.plan = longPlan(Math.min(longP.plan!.totalKm + (km - total), longP.plan!.totalKm * 1.3))
  }

  // 3) la sortie longue est toujours la plus longue de la semaine (sauf affûtage)
  if (phase !== 'Affûtage') {
    const longP = plans.find((p) => p.kind === 'longue')!
    const maxOther = Math.max(0, ...plans.filter((p) => p.kind !== 'longue').map((p) => p.plan!.totalKm))
    if (longP.plan!.totalKm <= maxOther) longP.plan = longPlan(Math.floor(maxOther) + 1)
  }

  return plans.map(({ kind, plan }) => ({
    id: uid('s'), weekN: volume.week, date: '', sport: 'course' as const, kind,
    title: runKindLabel(kind), status: 'prevue' as const, estMinutes: plan!.estMinutes, run: plan!,
  }))
}

/** Allure moyenne (s/km) d'un plan. */
export function describeBlock(b: RunBlock): string {
  const dist = b.meters ? (b.meters >= 1000 ? `${String(km1(b.meters / 1000)).replace('.', ',')} km` : `${b.meters} m`) : b.seconds ? (b.seconds >= 60 ? `${Math.round(b.seconds / 60)} min` : `${b.seconds} s`) : ''
  // course facile : à la sensation, sans chiffre (le seul risque est d'aller trop vite)
  if (b.easy) return `${dist} à l'aise, en pouvant parler`
  const reps = b.reps && b.reps > 1 ? `${b.reps} × ` : ''
  // fraction de piste (≤ 2000 m) : le temps à faire d'abord, dans la fourchette d'allure, puis l'allure entre parenthèses
  const p = b.paceSec ? Math.round(b.paceSec) : 0
  const time = b.meters && p ? repTimeText(b.meters, p - PACE_TOLERANCE, p + PACE_TOLERANCE) : undefined
  const pace = time ? ` en ${time} (${fmtPace(p - PACE_TOLERANCE)}–${fmtPace(p + PACE_TOLERANCE)}/km)` : b.paceSec ? ` à ${fmtPace(b.paceSec)}/km` : ''
  const rec = b.recSec && b.reps && b.reps > 1 ? `, récup ${b.recSec >= 120 ? `${Math.round(b.recSec / 60)} min` : `${b.recSec} s`} ${b.recLabel ?? 'trot'}` : ''
  return `${reps}${dist}${pace}${rec}`
}
