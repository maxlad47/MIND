// Calculs du suivi de poids : dernière pesée, moyenne sur 7 jours (la vraie tendance, le poids d'un jour bouge avec l'eau), écarts.
import type { WeightEntry } from './types'
import { addDays } from './utils'

/** 76,95 kg ; 77,0 kg ; 72,4 kg : le centième seulement quand il existe. */
export const fmtKg = (kg: number) => {
  const c = Math.round(kg * 100)
  return `${(c % 10 === 0 ? (c / 100).toFixed(1) : (c / 100).toFixed(2)).replace('.', ',')} kg`
}
export const fmtDelta = (d: number) => `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(1).replace('.', ',')} kg`

export const weightsOf = (all: WeightEntry[], clientId: string): WeightEntry[] =>
  all.filter((w) => w.clientId === clientId).sort((a, b) => a.date.localeCompare(b.date))

/** Moyenne des pesées des 7 jours finissant à `date` (au moins 3 pesées, sinon rien : pas de tendance sur 1 ou 2 points). */
export function avg7(list: WeightEntry[], date: string): number | undefined {
  const from = addDays(date, -6)
  const xs = list.filter((w) => w.date >= from && w.date <= date).map((w) => w.kg)
  if (xs.length < 3) return undefined
  return Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10
}

export interface WeightSummary {
  last?: WeightEntry
  /** Moyenne sur 7 jours aujourd'hui. */
  trend?: number
  /** Écart de la moyenne 7 jours par rapport à il y a 7 jours / 30 jours. */
  delta7?: number
  delta30?: number
  /** Pesées sur les 7 derniers jours. */
  count7: number
}

export function summarize(list: WeightEntry[], today: string): WeightSummary {
  const last = [...list].reverse().find((w) => w.date <= today)
  const trend = avg7(list, today)
  const was7 = avg7(list, addDays(today, -7))
  const was30 = avg7(list, addDays(today, -30))
  const r = (x: number) => Math.round(x * 10) / 10
  return {
    last, trend,
    delta7: trend !== undefined && was7 !== undefined ? r(trend - was7) : undefined,
    delta30: trend !== undefined && was30 !== undefined ? r(trend - was30) : undefined,
    count7: list.filter((w) => w.date > addDays(today, -7) && w.date <= today).length,
  }
}

/** Points du graphique, un par jour de la période : pesée (si présente) et moyenne 7 jours. */
export function series(list: WeightEntry[], from: string, to: string): { date: string; kg?: number; avg?: number }[] {
  const byDate = new Map(list.map((w) => [w.date, w.kg]))
  const out: { date: string; kg?: number; avg?: number }[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, kg: byDate.get(d), avg: avg7(list, d) })
  return out
}
