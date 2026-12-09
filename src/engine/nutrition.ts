// Diète : dépense énergétique, objectif calorique, macros, jours d'entraînement, ajustement hebdomadaire selon la tendance du poids.
// Tout est proposé : le client peut garder la proposition ou mettre ses propres chiffres (calories, calories entraînement / repos, macros).
import { addDays, mondayOf } from './utils'

export type Goal = 'maintien' | 'seche' | 'prise' | 'reverse'
export type Method = 'mind' | 'calculateur'
export type Sex = 'homme' | 'femme'
export type BmrEq = 'mifflin' | 'harris' | 'black' | 'henry' | 'tenhaaf' | 'cunningham' | 'tinsley'
export type Meal = 'petitdej' | 'dejeuner' | 'collation' | 'diner'

export const MEALS: { id: Meal; label: string }[] = [
  { id: 'petitdej', label: 'Petit-déjeuner' }, { id: 'dejeuner', label: 'Déjeuner' }, { id: 'collation', label: 'Collations' }, { id: 'diner', label: 'Dîner' },
]
export const GOALS: { id: Goal; label: string; text: string }[] = [
  { id: 'maintien', label: 'Maintien', text: 'Garder ton poids.' },
  { id: 'seche', label: 'Sèche', text: 'Perdre du gras en gardant le muscle.' },
  { id: 'prise', label: 'Prise de masse', text: 'Prendre du muscle sans trop de gras.' },
  { id: 'reverse', label: 'Reverse diet', text: 'Fin de sèche : remonter peu à peu jusqu\'au maintien sans reprendre de gras.' },
]
export const EQUATIONS: { id: BmrEq; label: string; needsLbm?: boolean }[] = [
  { id: 'mifflin', label: 'Mifflin-St Jeor (1990)' },
  { id: 'harris', label: 'Harris-Benedict révisée (Roza et Shizgal, 1984)' },
  { id: 'black', label: 'Black et al. (1996)' },
  { id: 'henry', label: 'Oxford / Henry (2005)' },
  { id: 'tenhaaf', label: 'ten Haaf & Weijs (2014), sportifs' },
  { id: 'cunningham', label: 'Cunningham (1980), masse maigre', needsLbm: true },
  { id: 'tinsley', label: 'Tinsley (2019), masse maigre', needsLbm: true },
]
/** Niveaux d'activité (NAP) du calculateur classique. */
export const NAP_LEVELS: { value: number; label: string; text: string }[] = [
  { value: 1.2, label: 'Sédentaire', text: 'Pas ou peu d\'exercice' },
  { value: 1.375, label: 'Légèrement actif', text: 'Sport 1 à 3 fois par semaine' },
  { value: 1.55, label: 'Modérément actif', text: 'Sport 3 à 5 fois par semaine' },
  { value: 1.725, label: 'Très actif', text: 'Sport 6 à 7 fois par semaine' },
  { value: 1.9, label: 'Intensément actif', text: 'Sport intense et métier physique' },
]

export interface Macros { kcal: number; p: number; c: number; f: number; fib: number }
export const ZERO: Macros = { kcal: 0, p: 0, c: 0, f: 0, fib: 0 }

export interface Body { sex: Sex; age: number; heightCm: number; weightKg: number; bodyFatPct?: number }

export interface NutritionSettings {
  /** = clientId */
  id: string
  clientId: string
  goal: Goal
  method: Method
  equation: BmrEq
  /** Calculateur classique : niveau d'activité. */
  nap: number
  /** Rythme visé en % du poids par semaine (sèche : perte, prise : gain). */
  rate?: number
  /** Calories différentes les jours d'entraînement et de repos. */
  cycling: boolean
  /** Maintien seulement : l'objectif suit la dépense du jour (montre). Remplace `cycling`. */
  adaptive?: boolean
  /** Chiffres choisis par le client : ils remplacent la proposition. */
  custom?: { kcal?: number; trainKcal?: number; restKcal?: number; proteinG?: number; fatG?: number }
  /** Somme des ajustements hebdomadaires acceptés (kcal/jour). */
  offset: number
  decisions: { week: string; delta: number; accepted: boolean; at: string }[]
  /** Reverse diet : apport de départ et pas d'augmentation par semaine. */
  reverseStartKcal?: number
  reverseStep?: number
  /** Données du corps saisies ici quand le formulaire d'inscription ne les a pas. */
  body?: { sex?: Sex; birthDate?: string; heightCm?: number; bodyFatPct?: number }
  startedAt: string
}

export const defaultSettings = (clientId: string, today: string): NutritionSettings => ({
  id: clientId, clientId, goal: 'maintien', method: 'mind', equation: 'mifflin', nap: 1.55, cycling: false, offset: 0, decisions: [], startedAt: today,
})
export const defaultRate = (g: Goal) => (g === 'seche' ? 0.5 : g === 'prise' ? 0.25 : 0)

// ------------------------------------------------------------------ dépense au repos

/** Métabolisme de base (kcal/jour). Les équations à masse maigre retombent sur Mifflin sans % de masse grasse. */
export function bmr(eq: BmrEq, b: Body): number {
  const { weightKg: kg, heightCm: cm, age } = b
  const man = b.sex === 'homme'
  const lbm = b.bodyFatPct !== undefined ? kg * (1 - b.bodyFatPct / 100) : undefined
  switch (eq) {
    case 'harris': return man ? 88.362 + 13.397 * kg + 4.799 * cm - 5.677 * age : 447.593 + 9.247 * kg + 3.098 * cm - 4.33 * age
    case 'black': return (man ? 1.083 : 0.963) * kg ** 0.48 * (cm / 100) ** 0.5 * age ** -0.13 * (1000 / 4.1855)
    case 'henry': return 14.2 * kg + 593
    case 'tenhaaf': return 0.239 * (49.94 * kg + 24.59 * cm - 34.014 * age + 799.257 * (man ? 1 : 0) + 122.502)
    case 'cunningham': if (lbm !== undefined) return 500 + 22 * lbm; break
    case 'tinsley': if (lbm !== undefined) return 25.9 * lbm + 284; break
  }
  return 10 * kg + 6.25 * cm - 5 * age + (man ? 5 : -161)
}

// ------------------------------------------------------------------ activité réelle

export interface ActivityInput {
  /** Pas par jour, moyenne des 14 derniers jours (undefined = pas de montre). */
  stepsAvg?: number
  /** Dépense des séances, moyenne par semaine (kcal). */
  trainingWeekKcal: number
  /** Jours d'entraînement par semaine. */
  trainingDays: number
}

/** Dépense nette d'une séance (au-dessus du repos). Muscu ≈ 5 MET ; course ≈ 1 kcal/kg/km. */
export function sessionKcal(s: { sport: 'muscu' | 'course'; minutes?: number; km?: number }, kg: number): number {
  if (s.sport === 'course') return Math.round((s.km ?? 0) * kg * 0.95)
  return Math.round(((s.minutes ?? 60) / 60) * kg * 4)
}
/** Pas au-delà de 4 000 (déjà compris dans « sédentaire ») : marche ≈ 0,5 kcal/kg/km au-dessus du repos, 1 000 pas ≈ 0,75 km → ≈ 0,4 kcal/kg pour 1 000 pas. */
export const stepsKcal = (steps: number | undefined, kg: number) => (steps === undefined ? 0 : Math.round(Math.max(0, steps - 4000) * kg * 0.0004))

// ------------------------------------------------------------------ objectif

export interface Target extends Macros { }
export interface Plan {
  bmr: number
  /** Dépense totale estimée (maintien). */
  tdee: number
  /** Détail de la dépense, pour l'expliquer au client. */
  parts: { label: string; kcal: number }[]
  /** Proposition de MIND, moyenne journalière. */
  proposed: number
  proposedTrain?: number
  proposedRest?: number
  /** Ce que le client suit (sa proposition ou ses chiffres). */
  base: number
  train?: number
  rest?: number
  /** Le client a mis ses propres calories / macros. */
  customKcal: boolean
  customMacros: boolean
  goalNote: string
}

const round10 = (n: number) => Math.round(n / 10) * 10
const floorKcal = (b: Body, bmrV: number) => Math.max(Math.round(bmrV), b.sex === 'femme' ? 1200 : 1500)

export function plan(s: NutritionSettings, b: Body, a: ActivityInput): Plan {
  const kg = b.weightKg
  const B = bmr(s.equation, b)
  let tdee: number
  const parts: Plan['parts'] = []
  if (s.method === 'calculateur') {
    tdee = B * s.nap
    parts.push({ label: 'Métabolisme de base', kcal: Math.round(B) }, { label: `Activité (NAP ${String(s.nap).replace('.', ',')})`, kcal: Math.round(tdee - B) })
  } else {
    const daily = B * 1.2
    const steps = stepsKcal(a.stepsAvg, kg)
    const training = Math.round(a.trainingWeekKcal / 7)
    tdee = daily + steps + training
    parts.push({ label: 'Métabolisme de base', kcal: Math.round(B) }, { label: 'Vie quotidienne', kcal: Math.round(daily - B) })
    if (a.stepsAvg !== undefined) parts.push({ label: `Pas (${Math.round(a.stepsAvg).toLocaleString('fr-FR')} / jour)`, kcal: steps })
    parts.push({ label: `Entraînement (${a.trainingDays} séance${a.trainingDays > 1 ? 's' : ''} / sem.)`, kcal: training })
  }
  const rate = s.rate ?? defaultRate(s.goal)
  let proposed: number, goalNote: string
  if (s.goal === 'seche') {
    const deficit = Math.min((rate / 100) * kg * 7700 / 7, tdee * 0.25)
    proposed = tdee - deficit
    goalNote = `Déficit de ${Math.round(deficit)} kcal/jour pour perdre environ ${String(rate).replace('.', ',')} % de ton poids par semaine.`
  } else if (s.goal === 'prise') {
    const surplus = Math.min((rate / 100) * kg * 7700 / 7, tdee * 0.15)
    proposed = tdee + surplus
    goalNote = `Surplus de ${Math.round(surplus)} kcal/jour pour prendre environ ${String(rate).replace('.', ',')} % de ton poids par semaine.`
  } else if (s.goal === 'reverse') {
    const start = s.reverseStartKcal ?? tdee * 0.8
    proposed = Math.min(tdee, start)
    goalNote = `Départ à ${round10(start)} kcal, puis +${s.reverseStep ?? 75} kcal par semaine si ton poids reste stable, jusqu'au maintien (${round10(tdee)} kcal).`
  } else {
    proposed = tdee
    goalNote = 'Autant que ce que tu dépenses.'
  }
  proposed = Math.max(floorKcal(b, B), round10(proposed + s.offset))
  if (s.goal === 'reverse') proposed = Math.min(proposed, round10(tdee))
  // calories variables : même total sur la semaine, plus les jours d'entraînement
  let proposedTrain: number | undefined, proposedRest: number | undefined
  const n = Math.min(6, Math.max(0, a.trainingDays))
  const cycling = s.cycling && !spendMode(s)
  if (cycling && n > 0) {
    const diff = Math.min(600, Math.max(200, Math.round((proposed * 0.18) / 50) * 50))
    proposedTrain = round10(proposed + (diff * (7 - n)) / 7)
    proposedRest = round10(proposed - (diff * n) / 7)
  }
  const c = s.custom ?? {}
  const customKcal = cycling ? c.trainKcal !== undefined || c.restKcal !== undefined : c.kcal !== undefined
  const train = cycling ? c.trainKcal ?? proposedTrain : undefined
  const rest = cycling ? c.restKcal ?? proposedRest : undefined
  const base = cycling && train !== undefined && rest !== undefined ? round10((train * n + rest * (7 - n)) / 7) : c.kcal ?? proposed
  return {
    bmr: Math.round(B), tdee: round10(tdee), parts, proposed, proposedTrain, proposedRest, base, train, rest,
    customKcal, customMacros: c.proteinG !== undefined || c.fatG !== undefined, goalNote,
  }
}

// ------------------------------------------------------------------ selon ma dépense (maintien)

/** Mode « selon ma dépense » actif : seulement en maintien (en sèche et en prise, on garde un objectif fixe). */
export const spendMode = (s: Pick<NutritionSettings, 'goal' | 'adaptive'>) => s.goal === 'maintien' && !!s.adaptive

/** Part de l'écart prise en compte (les montres surestiment souvent la dépense), plafond du bonus, jours de recul. */
export const SPEND_SHARE = 0.5
export const SPEND_CAP = 400
export const SPEND_DAYS = 14
const SPEND_MIN_DAYS = 5

export interface SpendDay { date: string; kcalActive?: number; steps?: number; sportKcal?: number }
export interface SpendBonus {
  /** Ajouté à la base, en direct : 0 tant que la journée n'est pas plus active que d'habitude, au plus SPEND_CAP. */
  bonus: number
  /** Retiré de la base : la moyenne des bonus passés, pour que le total de la semaine reste celui du maintien. */
  reduction: number
  /** `montre` = dépense active Garmin ; `pas` = estimation pas + sports (pas de kcal reçues). */
  source: 'montre' | 'pas'
  /** Activité du jour jusqu'ici et activité habituelle (kcal au-dessus du repos). */
  today: number
  usual: number
}

const measure = (h: SpendDay, src: SpendBonus['source'], kg: number): number | undefined =>
  src === 'montre' ? h.kcalActive : h.steps === undefined && h.sportKcal === undefined ? undefined : stepsKcal(h.steps, kg) + (h.sportKcal ?? 0)

/**
 * Bonus du jour : (activité du jour − activité habituelle des 14 jours d'avant) × 50 %, entre 0 et 400 kcal.
 * Il ne descend jamais sous 0 (le matin, la journée vient de commencer) ; à la place, la base baisse de la moyenne des bonus passés,
 * pour que la semaine reste au maintien. Il faut au moins 5 jours de données, sinon `undefined` (objectif fixe).
 */
export function spendBonus(days: SpendDay[], date: string, kg: number): SpendBonus | undefined {
  const day = days.find((d) => d.date === date)
  const prev = days.filter((d) => d.date < date && d.date >= addDays(date, -SPEND_DAYS))
  for (const source of ['montre', 'pas'] as const) {
    const past = prev.map((d) => measure(d, source, kg)).filter((v): v is number => v !== undefined)
    if (past.length < SPEND_MIN_DAYS) continue
    const usual = past.reduce((a, b) => a + b, 0) / past.length
    const raw = (v: number) => Math.min(SPEND_CAP, Math.max(0, (v - usual) * SPEND_SHARE))
    const today = (day && measure(day, source, kg)) ?? 0
    return { bonus: round10(raw(today)), reduction: round10(past.reduce((a, v) => a + raw(v), 0) / past.length), source, today: Math.round(today), usual: Math.round(usual) }
  }
  return undefined
}

/** Calories du jour : jour d'entraînement ou de repos si les calories varient. */
export const kcalFor = (p: Plan, trainingDay: boolean) => (p.train !== undefined && p.rest !== undefined ? (trainingDay ? p.train : p.rest) : p.base)

/** Protéines selon le poids (plus en sèche), lipides ≥ 0,9 g/kg et ≥ 20 % ; le reste en glucides ; fibres 14 g / 1 000 kcal. */
export function proposedMacros(goal: Goal, kg: number, kcal: number): { p: number; f: number } {
  const p = Math.round(kg * (goal === 'seche' ? 2.2 : goal === 'prise' ? 1.8 : 2))
  const f = Math.round(Math.max(kg * 0.9, (kcal * 0.2) / 9))
  return { p, f }
}
export function macrosFor(s: NutritionSettings, kg: number, kcal: number): Macros {
  const prop = proposedMacros(s.goal, kg, kcal)
  const p = s.custom?.proteinG ?? prop.p
  const f = s.custom?.fatG ?? prop.f
  const c = Math.max(0, Math.round((kcal - p * 4 - f * 9) / 4))
  return { kcal, p, f, c, fib: Math.round((kcal / 1000) * 14) }
}

// ------------------------------------------------------------------ ajustement hebdomadaire

export interface Suggestion { week: string; delta: number; title: string; text: string; switchTo?: Goal }

/**
 * Compare la tendance du poids (moyenne 7 jours, cette semaine contre la précédente) au rythme visé. Rien si : pas assez de pesées
 * (8 sur 14 jours), objectif démarré il y a moins de 10 jours, ou décision déjà prise cette semaine.
 */
export function weeklySuggestion(s: NutritionSettings, weights: { date: string; kg: number }[], today: string, tdee: number, current: number): Suggestion | undefined {
  const week = mondayOf(today)
  if (s.decisions.some((d) => d.week === week)) return undefined
  if (addDays(s.startedAt, 10) > today) return undefined
  const in14 = weights.filter((w) => w.date > addDays(today, -14) && w.date <= today)
  if (in14.length < 8) return undefined
  const avg = (from: string, to: string) => { const xs = weights.filter((w) => w.date > from && w.date <= to).map((w) => w.kg); return xs.length >= 3 ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined }
  const now = avg(addDays(today, -7), today), before = avg(addDays(today, -14), addDays(today, -7))
  if (now === undefined || before === undefined) return undefined
  const change = ((now - before) / before) * 100 // % par semaine
  const ch = `${change >= 0 ? '+' : '−'}${Math.abs(change).toFixed(2).replace('.', ',')} %`
  const rate = s.rate ?? defaultRate(s.goal)
  if (s.goal === 'seche') {
    if (change > -rate * 0.5) return { week, delta: -150, title: 'La sèche ralentit', text: `Ta tendance : ${ch} sur la semaine, pour −${rate} % visé. Je te propose −150 kcal par jour.` }
    if (change < -rate * 1.6) return { week, delta: 100, title: 'Tu perds un peu vite', text: `Ta tendance : ${ch} sur la semaine. Pour protéger ton muscle, je te propose +100 kcal par jour.` }
  } else if (s.goal === 'prise') {
    if (change < rate * 0.5) return { week, delta: 150, title: 'La prise de masse stagne', text: `Ta tendance : ${ch} sur la semaine, pour +${rate} % visé. Je te propose +150 kcal par jour.` }
    if (change > rate * 2) return { week, delta: -100, title: 'Tu prends un peu vite', text: `Ta tendance : ${ch} sur la semaine. Pour limiter le gras, je te propose −100 kcal par jour.` }
  } else if (s.goal === 'maintien') {
    if (change > 0.35) return { week, delta: -100, title: 'Ton poids monte', text: `Ta tendance : ${ch} sur la semaine. Je te propose −100 kcal par jour pour rester stable.` }
    if (change < -0.35) return { week, delta: 100, title: 'Ton poids baisse', text: `Ta tendance : ${ch} sur la semaine. Je te propose +100 kcal par jour pour rester stable.` }
  } else {
    if (change > 0.3) return undefined // le poids remonte : on attend une semaine stable avant de remonter encore
    if (current >= tdee - 20) return { week, delta: 0, switchTo: 'maintien', title: 'Reverse diet terminée', text: `Tu es arrivé à ton maintien (${round10(tdee)} kcal) avec un poids stable. Je te propose de passer en « Maintien ».` }
    const step = Math.min(s.reverseStep ?? 75, Math.max(0, round10(tdee - current)))
    return { week, delta: step, title: 'Reverse diet : on remonte', text: `Poids stable (${ch}). Je te propose +${step} kcal par jour cette semaine.` }
  }
  return undefined
}

// ------------------------------------------------------------------ aliments et journal

export interface FoodEntry {
  id: string
  meal: Meal
  /** 'c:<code Ciqual>', 'off:<code-barres>', 'r:<recette>', 'p:<aliment perso>' */
  key: string
  name: string
  grams: number
  per100: Macros
  /** Saisie en portions (recette, produit) : nombre et poids d'une portion. */
  portions?: number
  portionG?: number
  /** Plat entier (restaurant, estimation) : `per100` contient les valeurs du plat entier et `grams` vaut 100. Clé 'plat:<id>' ou 'p:<aliment perso>'. */
  dish?: boolean
}
export interface NutritionDay { id: string; clientId: string; date: string; entries: FoodEntry[] }
export interface Recipe { id: string; clientId: string; name: string; portions: number; /** Poids cuit total (sinon somme des ingrédients). */ cookedG?: number; ingredients: { key: string; name: string; grams: number; per100: Macros }[]; at: string }
/** `dish` : plat entier gardé pour plus tard, `per100` = valeurs du plat entier. */
export interface CustomFood { id: string; clientId: string; name: string; brand?: string; barcode?: string; per100: Macros; portionG?: number; dish?: boolean; at: string }

const r1 = (n: number) => Math.round(n * 10) / 10
export const scale = (m: Macros, grams: number): Macros => ({ kcal: (m.kcal * grams) / 100, p: (m.p * grams) / 100, c: (m.c * grams) / 100, f: (m.f * grams) / 100, fib: (m.fib * grams) / 100 })
export const add = (a: Macros, b: Macros): Macros => ({ kcal: a.kcal + b.kcal, p: a.p + b.p, c: a.c + b.c, f: a.f + b.f, fib: a.fib + b.fib })
export const totalOf = (entries: FoodEntry[]): Macros => entries.reduce((t, e) => add(t, scale(e.per100, e.grams)), ZERO)
export const roundM = (m: Macros): Macros => ({ kcal: Math.round(m.kcal), p: r1(m.p), c: r1(m.c), f: r1(m.f), fib: r1(m.fib) })

/** Recette → valeurs pour 100 g et poids d'une portion. */
export function recipeFood(r: Recipe): { per100: Macros; portionG: number; totalG: number } {
  const raw = r.ingredients.reduce((g, i) => g + i.grams, 0)
  const totalG = r.cookedG && r.cookedG > 0 ? r.cookedG : raw
  const tot = r.ingredients.reduce((t, i) => add(t, scale(i.per100, i.grams)), ZERO)
  const per100 = totalG > 0 ? scale(tot, 10000 / totalG) : ZERO
  return { per100: roundM(per100), portionG: Math.round(totalG / Math.max(1, r.portions)), totalG: Math.round(totalG) }
}

/** Recherche tolérante : sans accents ni casse, tous les mots doivent apparaître ; les noms qui commencent par la recherche d'abord. */
export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe')
export function searchFoods<T extends { name: string }>(list: T[], q: string, limit = 40): T[] {
  const words = norm(q).split(/[\s,']+/).filter((w) => w.length > 0)
  if (!words.length) return []
  const hits = list.filter((x) => { const n = norm(x.name); return words.every((w) => n.includes(w)) })
  const first = norm(q).trim()
  return hits.sort((a, b) => {
    const sa = norm(a.name).startsWith(first) ? 0 : 1, sb = norm(b.name).startsWith(first) ? 0 : 1
    return sa - sb || a.name.length - b.name.length
  }).slice(0, limit)
}

// ------------------------------------------------------------------ cru / cuit
// 100 g de pâtes cuites ≠ 100 g de pâtes crues (×2,5 environ) : l'état doit se voir, et on doit pouvoir dire ce qu'on a pesé.

export type CookState = 'cru' | 'cuit'
const CRU = /\b(crue?s?|sechee?s?|deshydratee?s?)\b/
const CUIT = /\b(cuite?s?|bouillie?s?|grillee?s?|poelee?s?|rotie?s?|sautee?s?|braisee?s?|frite?s?|vapeur|pochee?s?|a la coque|dur|au plat|brouille|mijotee?s?|etuvee? a l'eau)\b/
const COOK_SEGMENT = new RegExp(`^(?:${CRU.source}|${CUIT.source}|non salee?s?|salee?s?|[\\w/' ]*(?:cuite?s?|bouillie?s?|grillee?s?|poelee?s?|rotie?s?|sautee?s?|braisee?s?)\\b[\\w/' ]*)$`)

/** État de l'aliment d'après son nom (Ciqual l'écrit en toutes lettres : « crues », « bouilli/cuit à l'eau », « grillée/poêlée »…). */
export function cookState(name: string): CookState | undefined {
  const n = norm(name)
  if (/\bcrue?s?\b/.test(n)) return 'cru'
  if (CUIT.test(n)) return 'cuit'
  if (CRU.test(n)) return 'cru'
  return undefined
}

/** Nom sans les mentions de cuisson : « Pâtes sèches standard, cuites, non salées » → « pates seches standard ». */
const cookBase = (name: string) => norm(name).split(/\s*,\s*/).filter((s) => !COOK_SEGMENT.test(s.trim()) && !/^(sechee?s?|deshydratee?s?)$/.test(s.trim())).join(', ')

/** Le même aliment dans l'autre état (cru ↔ cuit), s'il existe dans la liste. Cuisson à l'eau d'abord, puis le nom le plus court. */
export function cookTwin<T extends { name: string; key: string }>(food: { name: string; key: string }, list: T[]): T | undefined {
  const st = cookState(food.name)
  if (!st) return undefined
  const base = cookBase(food.name)
  const other = list.filter((x) => x.key !== food.key && cookState(x.name) === (st === 'cru' ? 'cuit' : 'cru') && cookBase(x.name) === base)
  return other.sort((a, b) => (/bouilli|cuite?s?,|cuite?s?$/.test(norm(b.name)) ? 1 : 0) - (/bouilli|cuite?s?,|cuite?s?$/.test(norm(a.name)) ? 1 : 0) || a.name.length - b.name.length)[0]
}

/** Somme de contrôle EAN/UPC : écarte les lectures fausses. */
export function validEan(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false
  const d = code.split('').map(Number)
  const check = d.pop()!
  const sum = d.reverse().reduce((t, x, i) => t + x * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}

/** Ligne Ciqual compacte → aliment. */
export type CiqualRow = [number, string, number, number, number, number, number]
export const fromCiqual = (r: CiqualRow) => ({ key: `c:${r[0]}`, name: r[1], per100: { kcal: r[2], p: r[3], c: r[4], f: r[5], fib: r[6] } })

/** Produit Open Food Facts (API v2) → aliment, ou undefined si les valeurs nutritionnelles manquent. */
export function fromOff(code: string, p: Record<string, any> | undefined): { key: string; name: string; per100: Macros; portionG?: number } | undefined {
  const n = p?.nutriments
  if (!p || !n) return undefined
  const kcal = n['energy-kcal_100g'] ?? (n.energy_100g !== undefined ? n.energy_100g / 4.184 : undefined)
  if (kcal === undefined) return undefined
  const name = [p.product_name_fr || p.product_name, p.brands?.split(',')[0]].filter(Boolean).join(' · ') || `Produit ${code}`
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) || 0 : 0)
  const portion = num(p.serving_quantity)
  return { key: `off:${code}`, name, per100: roundM({ kcal: num(kcal), p: num(n.proteins_100g), c: num(n.carbohydrates_100g), f: num(n.fat_100g), fib: num(n.fiber_100g) }), ...(portion > 0 ? { portionG: Math.round(portion) } : {}) }
}
