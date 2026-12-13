// Sport guidé par MIND + séances libres du client (carnet) : MIND prévient quand une séance libre gêne une séance clé,
// il ne déplace ni ne modifie rien. Mêmes règles que le placement des programmes mixtes (combine.ts) :
//  - jambes chargées le jour de la sortie longue, la veille d'une sortie longue ou d'une séance de qualité, ou le lendemain de la sortie longue ;
//  - côté course libre : une sortie longue ou de qualité collée de la même façon à une grosse séance de jambes de MIND.

import { runClass } from './combine'
import { exerciseOf } from './exercises'
import { isCarnet, sessionFromTemplate, type Slot } from './libre'
import type { Paces, Program, Session } from './types'
import { LOWER_MUSCLES } from './types'
import { diffDays } from './utils'

/** Séance de muscu qui charge les jambes : celle de MIND porte `legLoad` ; pour une séance du client, au moins 6 séries de jambes (hors mollets). */
export function heavyLegs(s: Session): boolean {
  if (s.sport !== 'muscu') return false
  if (s.legLoad) return s.legLoad === 'heavy'
  const sets = (s.exercises ?? []).filter((e) => {
    const m = exerciseOf(e.exerciseId).muscle
    return LOWER_MUSCLES.includes(m) && m !== 'mollets'
  }).reduce((a, e) => a + e.sets, 0)
  return sets >= 6
}

const name = (s: Session) => (runClass(s) === 'long' ? 'ta sortie longue' : `« ${s.title} »`)

/** Avertissement pour la séance libre `own` face à la séance guidée `g` (`d` = jours de `own` à `g`), ou null. */
function clash(own: Session, g: Session, d: number): string | null {
  const ownRun = runClass(own)
  const gRun = runClass(g)
  if (heavyLegs(own) && gRun) {
    if (d === 0 && gRun === 'long') return 'Jambes chargées le jour de ta sortie longue'
    if (d === 1 && (gRun === 'long' || gRun === 'quality')) return `Jambes chargées la veille de ${name(g)}`
    if (d === -1 && gRun === 'long') return 'Jambes chargées le lendemain de ta sortie longue'
  }
  if (heavyLegs(g) && (ownRun === 'long' || ownRun === 'quality')) {
    if (d === -1) return `Le lendemain de « ${g.title} » (jambes chargées)`
    if (d === 0 && ownRun === 'long') return `Le même jour que « ${g.title} » (jambes chargées)`
    if (d === 1 && ownRun === 'long') return `La veille de « ${g.title} » (jambes chargées)`
  }
  return null
}

const active = (s: Session) => s.status !== 'sautee' && s.status !== 'manquee'
/** Séance guidée par MIND : ni issue du carnet, ni ajoutée « en plus ». */
const guided = (s: Session) => !isCarnet(s) && !s.extra && active(s)

/**
 * Avertissements des séances du carnet encore à faire (à partir de `today`), par identifiant de séance.
 * Sans séance guidée (mode libre), aucun avertissement : le client organise sa semaine comme il veut.
 */
export function mixWarnings(sessions: Session[], today = ''): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const g = sessions.filter(guided)
  if (!g.length) return out
  for (const own of sessions) {
    if (!isCarnet(own) || own.status !== 'prevue' || own.date < today) continue
    const msgs = [...new Set(g.map((x) => clash(own, x, diffDays(own.date, x.date))).filter((m): m is string => !!m))]
    if (msgs.length) out.set(own.id, msgs)
  }
  return out
}

export const programWarnings = (p: Program, today = ''): Map<string, string[]> => mixWarnings(p.weeks.flatMap((w) => w.sessions), today)

/** Avertissements d'un planning en cours de réglage (aperçu) : clé « date|modèle ». */
export function planningWarnings(p: Program, slots: Slot[], paces?: Paces): Map<string, string[]> {
  const tpl = new Map((p.libre?.templates ?? []).map((t) => [t.id, t]))
  const fake = slots.flatMap((sl) => {
    const t = tpl.get(sl.templateId)
    return t ? [{ key: `${sl.date}|${sl.templateId}`, s: sessionFromTemplate(t, sl.date, 0, false, paces) }] : []
  })
  const res = mixWarnings([...p.weeks.flatMap((w) => w.sessions).filter((s) => !isCarnet(s)), ...fake.map((f) => f.s)])
  const out = new Map<string, string[]>()
  for (const f of fake) { const m = res.get(f.s.id); if (m) out.set(f.key, m) }
  return out
}
