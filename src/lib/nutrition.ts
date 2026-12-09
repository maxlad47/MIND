// Diète côté app : relie le moteur (engine/nutrition) aux données du client — corps (formulaire, réglages, balance), pas (Garmin),
// séances (programme), journal. Aussi : table Ciqual (chargée à la demande) et produits Open Food Facts (code-barres, recherche).
import { allSessions } from '@/engine/adapt'
import {
  fromCiqual, fromOff, kcalFor, macrosFor, plan, sessionKcal, spendBonus, spendMode, weeklySuggestion,
  type ActivityInput, type Body, type CiqualRow, type Macros, type NutritionSettings, type Plan, type SpendBonus, type Suggestion,
} from '@/engine/nutrition'
import { addDays, ageFrom, mondayOf } from '@/engine/utils'
import { summarize, weightsOf } from '@/engine/weight'
import { nutritionSettingsOf, questionnaireOf, type DB } from './store'

/** Corps du client : réglages de la diète d'abord, puis formulaire d'inscription ; poids = moyenne 7 jours de la balance, sinon dernière pesée, sinon formulaire. */
export function bodyOf(d: DB, clientId: string, today: string): { body?: Body; missing: string[]; weightSource: 'balance' | 'formulaire' | 'aucun' } {
  const s = nutritionSettingsOf(d, clientId, today)
  const q = questionnaireOf(d, clientId)
  const sex = s.body?.sex ?? (q?.sex === 'femme' ? 'femme' : q?.sex === 'homme' ? 'homme' : undefined)
  const birth = s.body?.birthDate ?? q?.birthDate
  const heightCm = s.body?.heightCm ?? q?.heightCm
  const ws = summarize(weightsOf(d.weights, clientId), today)
  const weightKg = ws.trend ?? ws.last?.kg ?? q?.weightKg
  const missing = [!sex && 'sexe', !birth && 'date de naissance', !heightCm && 'taille', !weightKg && 'poids'].filter(Boolean) as string[]
  const weightSource = ws.trend !== undefined || ws.last ? 'balance' : weightKg ? 'formulaire' : 'aucun'
  if (missing.length) return { missing, weightSource }
  return { body: { sex: sex!, age: ageFrom(birth!, today), heightCm: heightCm!, weightKg: weightKg!, bodyFatPct: s.body?.bodyFatPct ?? ws.last?.fatPct }, missing, weightSource }
}

const sessionsOf = (d: DB, clientId: string) => d.programs.filter((p) => p.clientId === clientId).flatMap((p) => allSessions(p))

/** Activité réelle : pas moyens sur 14 jours, séances faites sur 14 jours (à défaut : prévues sur 2 semaines). */
export function activityOf(d: DB, clientId: string, today: string, kg: number): ActivityInput {
  const steps = d.health.filter((h) => h.clientId === clientId && h.date > addDays(today, -14) && h.date <= today && h.steps !== undefined).map((h) => h.steps!)
  const sessions = sessionsOf(d, clientId)
  const kcalOf = (s: (typeof sessions)[number]) => sessionKcal({ sport: s.sport, minutes: s.durationMin ?? s.estMinutes, km: s.runLog?.km ?? s.run?.totalKm }, kg)
  const done = sessions.filter((s) => s.status === 'faite' && s.date > addDays(today, -14) && s.date <= today)
  const monday = mondayOf(today)
  const planned = sessions.filter((s) => s.date >= monday && s.date < addDays(monday, 14) && s.status !== 'sautee')
  const src = done.length ? done : planned
  const weekKcal = Math.round(src.reduce((t, s) => t + kcalOf(s), 0) / 2)
  const thisWeek = new Set(sessions.filter((s) => s.date >= monday && s.date < addDays(monday, 7) && s.status !== 'sautee').map((s) => s.date)).size
  const trainingDays = thisWeek || Math.round(new Set(done.map((s) => s.date)).size / 2)
  return { stepsAvg: steps.length >= 5 ? steps.reduce((a, b) => a + b, 0) / steps.length : undefined, trainingWeekKcal: weekKcal, trainingDays }
}

/** Jour d'entraînement : une séance prévue ou faite ce jour-là (pas sautée), une sortie importée, ou un sport vu par la montre (padel, vélo… ; pas la marche). */
export function isTrainingDay(d: DB, clientId: string, date: string): boolean {
  return sessionsOf(d, clientId).some((s) => s.date === date && s.status !== 'sautee' && s.status !== 'manquee')
    || d.importedRuns.some((r) => r.clientId === clientId && r.startAt?.slice(0, 10) === date && r.status !== 'ignoree')
    || d.health.some((h) => h.clientId === clientId && h.date === date && !!h.sports?.some((t) => t !== 'marche'))
}

/** Montre qui envoie des données (pas ou dépense) sur les 14 derniers jours : condition pour proposer « selon ma dépense ». */
export const hasWatchData = (d: DB, clientId: string, today: string): boolean =>
  d.health.some((h) => h.clientId === clientId && h.date > addDays(today, -14) && h.date <= today && (h.steps !== undefined || h.kcalActive !== undefined))

export interface DayTarget {
  settings: NutritionSettings; body?: Body; missing: string[]; plan?: Plan; activity?: ActivityInput; trainingDay: boolean; target?: Macros; suggestion?: Suggestion
  /** Mode « selon ma dépense » (maintien) : bonus du jour et base ajustée. `undefined` si le mode est coupé ou s'il manque des données. */
  spend?: SpendBonus
}

export function targetFor(d: DB, clientId: string, date: string, today: string): DayTarget {
  const settings = nutritionSettingsOf(d, clientId, today)
  const { body, missing } = bodyOf(d, clientId, today)
  const trainingDay = isTrainingDay(d, clientId, date)
  if (!body) return { settings, missing, trainingDay }
  const activity = activityOf(d, clientId, today, body.weightKg)
  const p = plan(settings, body, activity)
  const spend = spendMode(settings) ? spendBonus(d.health.filter((h) => h.clientId === clientId), date, body.weightKg) : undefined
  const kcal = spend ? p.base - spend.reduction + spend.bonus : kcalFor(p, trainingDay)
  const suggestion = date === today ? weeklySuggestion(settings, weightsOf(d.weights, clientId), today, p.tdee, p.base) : undefined
  return { settings, body, missing, plan: p, activity, trainingDay, target: macrosFor(settings, body.weightKg, kcal), suggestion, spend }
}

// ------------------------------------------------------------------ bases d'aliments

let ciqual: Promise<ReturnType<typeof fromCiqual>[]> | null = null
/** Table Ciqual (ANSES 2020, ~2 300 aliments, 160 Ko) : chargée une fois, à la première recherche. */
export function loadCiqual(): Promise<ReturnType<typeof fromCiqual>[]> {
  ciqual ??= fetch(`${import.meta.env.BASE_URL}ciqual.json`).then((r) => r.json() as Promise<CiqualRow[]>).then((rows) => rows.map(fromCiqual)).catch((e) => { ciqual = null; throw e })
  return ciqual
}

const OFF_FIELDS = 'product_name,product_name_fr,brands,nutriments,serving_quantity,code'
/** Produit par code-barres (Open Food Facts). `null` = inconnu ou sans valeurs nutritionnelles ; exception = réseau. */
export async function productByBarcode(code: string) {
  const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`)
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`Open Food Facts ${r.status}`)
  const j = await r.json() as { status?: number; product?: Record<string, unknown> }
  return j.status === 1 ? fromOff(code, j.product) ?? null : null
}
/** Recherche de produits du commerce (Open Food Facts), en complément de Ciqual. */
export async function searchProducts(q: string) {
  const r = await fetch(`https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=20&fields=${OFF_FIELDS}&lc=fr&cc=fr`)
  if (!r.ok) throw new Error(`Open Food Facts ${r.status}`)
  const j = await r.json() as { products?: Record<string, any>[] }
  return (j.products ?? []).map((p) => fromOff(String(p.code ?? ''), p)).filter((x): x is NonNullable<typeof x> => !!x && x.key !== 'off:')
}
