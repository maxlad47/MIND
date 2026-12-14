// Jour de course : allure par tronçon, ravitaillement, check-list de la veille, puis récupération après la course.
// TypeScript pur, sans interface.

import { DIST_KM, racePace } from './running'
import type { Program, RaceDistance, Session } from './types'

export interface RaceSegment {
  /** « km 1 à 2 », « km 9 à l'arrivée ». */
  label: string
  /** Allure visée (s/km) ; absente = à la sensation (fin de course). */
  paceSec?: number
  text: string
}

export interface RaceStrategy {
  paceSec: number
  segments: RaceSegment[]
  /** Gels : minute de course et kilomètre approximatif. Vide sur 5 et 10 km. */
  gels: { minute: number; km: number }[]
  drink: string
  /** Check-list de la veille et du matin. */
  checklist: string[]
}

/** Départ un peu plus prudent (s/km plus lent), et longueur du départ prudent puis de la fin libre (km). */
const PLAN: Record<RaceDistance, { slower: number; start: number; finish: number }> = {
  '5k': { slower: 3, start: 1, finish: 1 },
  '10k': { slower: 3, start: 2, finish: 2 },
  semi: { slower: 3, start: 5, finish: 5 },
  marathon: { slower: 5, start: 10, finish: 10 },
}

const kmText = (a: number, b: number | 'fin') => (b === 'fin' ? `km ${a} à l'arrivée` : a === b ? `km ${a}` : `km ${a} à ${b}`)

/** Allure visée le jour J : l'objectif chrono s'il y en a un, sinon l'allure de course des allures actuelles. */
export function racePaceOf(program: Program): number | undefined {
  const d = program.q.run.distance
  if (program.q.run.objective === 'chrono' && program.q.run.targetSeconds) return program.q.run.targetSeconds / DIST_KM[d]
  return program.paces ? racePace(program.paces, d) : undefined
}

export function raceStrategy(distance: RaceDistance, paceSec: number): RaceStrategy {
  const dist = DIST_KM[distance]
  const plan = PLAN[distance]
  const endKm = Math.floor(dist)
  const midTo = endKm - plan.finish
  const segments: RaceSegment[] = [
    { label: kmText(1, plan.start), paceSec: paceSec + plan.slower, text: `Un peu plus lent que ton allure (+${plan.slower} s/km) : le départ va toujours trop vite, laisse partir les autres.` },
    { label: kmText(plan.start + 1, midTo), paceSec, text: 'Ton allure de course, régulière. Si ça monte ou qu\'il y a du vent, garde l\'effort plutôt que l\'allure.' },
    { label: kmText(midTo + 1, 'fin'), text: distance === 'marathon' ? 'Tiens ton allure le plus longtemps possible. Si tu te sens bien au 35e, tu peux accélérer un peu.' : 'Si tu te sens bien, accélère progressivement jusqu\'à l\'arrivée.' },
  ]
  const totalMin = (paceSec * dist) / 60
  const gels: { minute: number; km: number }[] = []
  if (distance === 'semi' || distance === 'marathon') {
    // un gel toutes les 35 minutes environ, pas dans le dernier quart d'heure
    for (let m = 35; m < totalMin - 15; m += 35) gels.push({ minute: m, km: Math.round((m * 60) / paceSec) })
  }
  const drink = distance === 'marathon' ? 'Bois quelques gorgées à chaque ravitaillement, dès le premier.'
    : distance === 'semi' ? 'Quelques gorgées aux ravitaillements, surtout s\'il fait chaud.'
      : 'Pas besoin de boire pendant la course, sauf forte chaleur.'
  const long = distance === 'semi' || distance === 'marathon'
  const checklist = [
    'Dossard, épingles ou porte-dossard',
    'Tenue et chaussures déjà portées à l\'entraînement : rien de neuf le jour J',
    'Montre chargée',
    ...(long ? ['Gels déjà testés en sortie longue', 'Glucides les deux jours avant : pâtes, riz, pain, et un peu moins de fibres'] : []),
    'Petit-déjeuner habituel, 3 heures avant le départ',
    'Arriver 45 minutes avant le départ pour l\'échauffement',
  ]
  return { paceSec, segments, gels, drink, checklist }
}

/** La course a eu lieu : la date est passée et la séance « Course » existe. */
export const raceSessionOf = (program: Program): Session | undefined =>
  program.weeks.flatMap((w) => w.sessions).find((s) => s.kind === 'course')
