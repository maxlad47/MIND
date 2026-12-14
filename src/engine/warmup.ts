// Séries d'échauffement calculées avant un gros exercice à la barre.
// Affichées en gris, jamais enregistrées : hors volume, hors records, hors progression.

import { exerciseOf, isTimed } from './exercises'
import type { Session } from './types'

export interface WarmupSet {
  kg: number
  reps: number
  /** Barre à vide. */
  bar?: boolean
}

export const BAR_KG = 20
/** En dessous, la charge de travail est assez légère pour se passer d'échauffement. */
export const WARMUP_MIN_KG = 40

const STEPS: { pct: number; reps: number }[] = [
  { pct: 0.5, reps: 5 },
  { pct: 0.7, reps: 3 },
  { pct: 0.85, reps: 1 },
]

const round25 = (kg: number) => Math.round(kg / 2.5) * 2.5

/** Barre à vide × 10, puis 50 % × 5, 70 % × 3, 85 % × 1 de la charge de travail (arrondi 2,5 kg). */
export function warmupSets(workKg: number | undefined, barKg = BAR_KG): WarmupSet[] {
  if (!workKg || workKg < WARMUP_MIN_KG) return []
  const out: WarmupSet[] = [{ kg: barKg, reps: 10, bar: true }]
  for (const s of STEPS) {
    const kg = round25(workKg * s.pct)
    if (kg <= out[out.length - 1].kg || kg >= workKg) continue
    out.push({ kg, reps: s.reps })
  }
  return out
}

/**
 * Exercices de la séance qui reçoivent un échauffement : à la barre, polyarticulaires, hors groupe,
 * et le premier de chaque mouvement (un squat puis un squat avant : seul le premier).
 */
export function warmupTargets(session: Session): Set<string> {
  const grouped = new Set((session.groups ?? []).flatMap((g) => g.exerciseIds))
  const seen = new Set<string>()
  const out = new Set<string>()
  for (const e of session.exercises ?? []) {
    if (grouped.has(e.id) || isTimed(e.exerciseId)) continue
    const ex = exerciseOf(e.exerciseId)
    if (ex.equipment !== 'barre' || !ex.compound) continue
    if (seen.has(ex.pattern)) continue
    seen.add(ex.pattern)
    out.add(e.id)
  }
  return out
}
