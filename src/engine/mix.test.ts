// Accompagnement sport par sport : formulaire, carnet à côté d'un programme MIND, avertissements entre les deux.
import { describe, expect, it } from 'vitest'
import { allSessions, handleMissed, ruleBasedWeeklyAnalysis } from './adapt'
import { BASE_Q, P_DEBUTANT } from './fixtures'
import {
  coachingOf, emptyCarnet, freeSports, guidedSports, hasCarnet, newLibreProgram, newRunTemplate, newTemplate, newTemplateExercise, normalizeCoaching,
  previewPlanning, syncFree, withCoaching,
} from './libre'
import { heavyLegs, planningWarnings, programWarnings } from './mix'
import { generateProgram } from './program'
import type { LibrePlanning, Program, Questionnaire, SessionTemplate } from './types'
import { addDays, weekday } from './utils'

const MON = '2026-03-02' // un lundi

function tpl(name: string, ...ids: string[]): SessionTemplate {
  const t = newTemplate(name)
  t.exercises = ids.map((id) => newTemplateExercise(id))
  return t
}
const PUSH = tpl('Push', 'dev_couche_barre', 'dev_militaire_barre')
const LEGS = tpl('Legs', 'squat_barre', 'presse_cuisses') // 6 séries de jambes : séance chargée
const fixed = (map: Record<number, SessionTemplate>): LibrePlanning => ({ mode: 'fixe', days: [0, 1, 2, 3, 4, 5, 6].map((d) => map[d]?.id ?? null) })

/** Plan de course MIND (sorties mardi, jeudi, samedi ; sortie longue le samedi) + la muscu du client dans son carnet. */
const RUN_Q: Questionnaire = {
  ...BASE_Q, programType: 'course', ownSport: 'muscu', runSessions: 3, startDate: MON, availableDays: [1, 3, 5], dayPrefs: { run: [1, 3, 5], longRun: 5 },
  run: { distance: 'semi', raceDate: addDays(MON, 7 * 11 + 6), objective: 'finir', level: 'intermediaire', weeklyKm: 25, longestKm: 12, vma: 15 },
}
function marathonWithCarnet(templates: SessionTemplate[], planning: LibrePlanning): Program {
  const p = generateProgram(RUN_Q, { clientId: 'c', now: MON })
  p.libre = { ...emptyCarnet(), templates, planning }
  return syncFree(p, MON)
}

describe('formulaire : accompagnement sport par sport', () => {
  it('lit les trois choix (MIND, mes séances, je n\'en fais pas), y compris l\'ancien format', () => {
    expect(coachingOf({ mode: 'genere', programType: 'mixte' })).toEqual({ muscu: 'mind', course: 'mind' })
    expect(coachingOf({ mode: 'genere', programType: 'course', ownSport: 'muscu' })).toEqual({ muscu: 'libre', course: 'mind' })
    expect(coachingOf({ programType: 'muscu' })).toEqual({ muscu: 'mind', course: 'non' })
    expect(coachingOf({ mode: 'libre', programType: 'muscu' })).toEqual({ muscu: 'libre', course: 'libre' })
    expect(coachingOf({ mode: 'libre', programType: 'mixte' })).toEqual({ muscu: 'libre', course: 'mind' }) // ancien « libre + plan de course »
  })

  it('écrit le choix dans le formulaire ; rien d\'accompagné = mode libre', () => {
    const q = { ...BASE_Q }
    expect(withCoaching(q, { muscu: 'mind', course: 'libre' })).toMatchObject({ mode: 'genere', programType: 'muscu', ownSport: 'course' })
    expect(withCoaching(q, { muscu: 'libre', course: 'mind' })).toMatchObject({ mode: 'genere', programType: 'course', ownSport: 'muscu' })
    expect(withCoaching(q, { muscu: 'mind', course: 'mind' }).ownSport).toBeUndefined()
    expect(withCoaching(q, { muscu: 'mind', course: 'non' }).ownSport).toBeUndefined()
    expect(withCoaching({ ...q, ownSport: 'course' as const }, { muscu: 'non', course: 'non' })).toMatchObject({ mode: 'libre', programType: 'muscu' })
    expect(withCoaching({ ...q, ownSport: 'course' as const }, { muscu: 'non', course: 'non' }).ownSport).toBeUndefined()
  })

  it('normalise l\'ancien format et un sport à la fois guidé et « libre »', () => {
    expect(normalizeCoaching({ ...BASE_Q, mode: 'libre' as const, programType: 'mixte' as const })).toMatchObject({ mode: 'genere', programType: 'course', ownSport: 'muscu' })
    expect(normalizeCoaching({ ...BASE_Q, programType: 'mixte' as const, ownSport: 'muscu' as const }).ownSport).toBeUndefined()
    const q = { ...BASE_Q, programType: 'course' as const, ownSport: 'muscu' as const }
    expect(normalizeCoaching(q)).toBe(q)
  })
})

describe('carnet dans un programme MIND', () => {
  it('le carnet se place dans les semaines du programme, sans toucher aux séances de MIND', () => {
    const base = generateProgram(RUN_Q, { clientId: 'c', now: MON })
    const p = syncFree({ ...structuredClone(base), libre: { ...emptyCarnet(), templates: [PUSH], planning: fixed({ 0: PUSH }) } }, MON)
    expect(guidedSports(p)).toEqual(['course'])
    expect(freeSports(p)).toEqual(['muscu'])
    expect(hasCarnet(p)).toBe(true)
    // séances de MIND identiques, semaines inchangées
    expect(JSON.stringify(allSessions(p).filter((s) => !s.templateId))).toBe(JSON.stringify(allSessions(base)))
    expect(p.weeks.length).toBe(base.weeks.length)
    expect(p.q.availableDays).toEqual(RUN_Q.availableDays)
    const pushes = allSessions(p).filter((s) => s.templateId === PUSH.id)
    expect(pushes.length).toBeGreaterThan(0)
    expect(pushes.every((s) => weekday(s.date) === 0 && s.sport === 'muscu')).toBe(true)
  })

  it('sans sport géré par le client, pas de carnet actif (le carnet gardé ne planifie rien)', () => {
    const p = generateProgram({ ...RUN_Q, ownSport: undefined }, { clientId: 'c', now: MON })
    p.libre = { ...emptyCarnet(), templates: [PUSH], planning: fixed({ 0: PUSH }) }
    expect(hasCarnet(p)).toBe(false)
    expect(syncFree(p, MON)).toBe(p)
  })

  it('séance du carnet manquée : jamais déplacée par MIND ; le bilan ne propose rien à cause d\'elle', () => {
    const p = marathonWithCarnet([PUSH], fixed({ 0: PUSH, 2: PUSH }))
    const late = addDays(MON, 7)
    const synced = syncFree(p, late)
    const res = handleMissed(synced, late, RUN_Q.availableDays)
    const pushes = allSessions(res.program).filter((s) => s.templateId && s.date < late)
    expect(pushes.length).toBe(2)
    expect(pushes.every((s) => s.status === 'manquee' && !s.movedFrom)).toBe(true)
    expect(res.adaptations.some((a) => a.undo?.sessions.some((x) => x.templateId))).toBe(false)
    // semaine 1 : toutes les sorties de MIND faites, les deux séances libres manquées → aucune suggestion d'allègement
    for (const s of res.program.weeks[0].sessions) if (!s.templateId) s.status = 'faite'
    expect(ruleBasedWeeklyAnalysis(res.program, 1, late).suggestions).toHaveLength(0)
  })
})

describe('avertissements entre le sport guidé et le carnet', () => {
  it('jambes chargées la veille de la sortie longue : avertissement sur la séance du client', () => {
    const p = marathonWithCarnet([LEGS], fixed({ 4: LEGS })) // vendredi
    const w = programWarnings(p, MON)
    const legs = allSessions(p).filter((s) => s.templateId === LEGS.id)
    expect(legs.length).toBeGreaterThan(0)
    expect(heavyLegs(legs[0])).toBe(true)
    const withLong = legs.filter((s) => allSessions(p).some((x) => x.kind === 'longue' && x.date === addDays(s.date, 1)))
    expect(withLong.length).toBeGreaterThan(0)
    for (const s of withLong) expect(w.get(s.id)).toContain('Jambes chargées la veille de ta sortie longue')
    // seules les séances du carnet portent un avertissement
    for (const id of w.keys()) expect(allSessions(p).find((s) => s.id === id)!.templateId).toBeTruthy()
  })

  it('le lendemain de la sortie longue aussi ; une séance du haut du corps, jamais', () => {
    const p = marathonWithCarnet([LEGS, PUSH], fixed({ 6: LEGS, 4: PUSH }))
    const w = programWarnings(p, MON)
    const sunday = allSessions(p).find((s) => s.templateId === LEGS.id && allSessions(p).some((x) => x.kind === 'longue' && x.date === addDays(s.date, -1)))!
    expect(w.get(sunday.id)).toContain('Jambes chargées le lendemain de ta sortie longue')
    expect(allSessions(p).filter((s) => s.templateId === PUSH.id).some((s) => w.has(s.id))).toBe(false)
  })

  it('course libre : une séance de qualité le lendemain d\'une grosse séance de jambes de MIND', () => {
    const q: Questionnaire = { ...P_DEBUTANT, programType: 'muscu', ownSport: 'course', startDate: MON, muscuSessions: 3, availableDays: [0, 2, 4], dayPrefs: { muscu: [0, 2, 4] } }
    const p = generateProgram(q, { clientId: 'c', now: MON })
    const legsDay = allSessions(p).find((s) => s.legLoad === 'heavy')
    expect(legsDay).toBeTruthy()
    const vma = newRunTemplate('vma', 'VMA')
    p.libre = { ...emptyCarnet(), templates: [vma], runPlanning: fixed({ [(weekday(legsDay!.date) + 1) % 7]: vma }), planning: fixed({}) }
    const synced = syncFree(p, MON)
    const w = programWarnings(synced, MON)
    const next = allSessions(synced).find((s) => s.templateId === vma.id && s.date === addDays(legsDay!.date, 1))
    expect(next).toBeTruthy()
    expect(w.get(next!.id)?.[0]).toMatch(/^Le lendemain de « .+ » \(jambes chargées\)$/)
  })

  it('mode libre : aucun avertissement, le client organise sa semaine comme il veut', () => {
    const long = newRunTemplate('longue', 'Sortie longue')
    const p = newLibreProgram({ ...BASE_Q, mode: 'libre', programType: 'muscu' }, { clientId: 'c', now: MON, templates: [LEGS, long], planning: fixed({ 4: LEGS }) })
    p.libre!.runPlanning = fixed({ 5: long })
    const synced = syncFree(p, MON)
    expect(allSessions(synced).some((s) => s.templateId === long.id)).toBe(true)
    expect(programWarnings(synced, MON).size).toBe(0)
  })

  it('aperçu du planning : l\'avertissement apparaît avant d\'enregistrer', () => {
    const p = marathonWithCarnet([LEGS], fixed({}))
    const draft = fixed({ 4: LEGS })
    const slots = previewPlanning(p, draft, MON, 14)
    const w = planningWarnings(p, slots)
    const friday = slots.find((sl) => allSessions(p).some((x) => x.kind === 'longue' && x.date === addDays(sl.date, 1)))!
    expect(w.get(`${friday.date}|${LEGS.id}`)).toContain('Jambes chargées la veille de ta sortie longue')
  })
})
