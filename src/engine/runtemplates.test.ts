// Course en mode libre (séances de course modèles, planning de course, allures de la montre)
// et plans de course MIND sans date / « Garder la forme » / 5 km.
import { describe, expect, it } from 'vitest'
import { allSessions } from './adapt'
import { BASE_Q } from './fixtures'
import {
  librePaces, newLibreProgram, newRunTemplate, newTemplate, newTemplateExercise, runPlanFromTemplate, runPreset, syncFree, vmaFromWatch, withExtraSession,
} from './libre'
import { generateProgram, nextStrengthCycle } from './program'
import { computePaces, DIST_LABEL } from './running'
import { newStep } from './runsteps'
import type { LibrePlanning, Program, Questionnaire, SessionTemplate } from './types'
import { addDays, weekday } from './utils'

const MON = '2026-03-02' // un lundi

const PUSH = (() => { const t = newTemplate('Push'); t.exercises = [newTemplateExercise('dev_couche_barre')]; return t })()
// ancien format (avant les étapes), allure de référence VMA : repris tel quel, l'allure suit la VMA
const VMA10: SessionTemplate = {
  id: 'tpl-vma10', name: '10 × 400 m', sport: 'course', exercises: [],
  run: { kind: 'vma', warmupMin: 15, cooldownMin: 10, blocks: [{ id: 'rb1', reps: 10, meters: 400, pace: 'vma', recSec: 60, recLabel: 'trot' }] },
}
const TENK = (() => { const t = newRunTemplate('ef', '10 km du samedi'); t.run!.steps = [newStep('course', { type: 'distance', meters: 10000 })]; return t })()
const fixed = (map: Record<number, SessionTemplate>): LibrePlanning => ({ mode: 'fixe', days: [0, 1, 2, 3, 4, 5, 6].map((d) => map[d]?.id ?? null) })

function mk(extra: Partial<Program['libre']> = {}, q: Partial<Questionnaire> = {}): Program {
  const p = newLibreProgram({ ...BASE_Q, mode: 'libre', programType: 'muscu', ...q }, { clientId: 'c1', now: MON, templates: [PUSH, VMA10, TENK], planning: fixed({ 0: PUSH, 3: PUSH }) })
  Object.assign(p.libre!, extra)
  return syncFree(p, MON)
}
const runs = (p: Program) => allSessions(p).filter((s) => s.sport === 'course' && !s.extra).sort((a, b) => a.date.localeCompare(b.date))
const muscu = (p: Program) => allSessions(p).filter((s) => s.sport === 'muscu' && !s.extra)

describe('course perso en mode libre', () => {
  it('deux plannings indépendants dans le même agenda : muscu et course le même jour', () => {
    const p = mk({ runPlanning: fixed({ 1: VMA10, 5: TENK, 0: TENK }) })
    const firstWeek = allSessions(p).filter((s) => s.date < addDays(MON, 7))
    // lundi : Push + 10 km, mardi : 10 × 400 m, jeudi : Push, samedi : 10 km
    expect(firstWeek.filter((s) => s.date === MON).map((s) => s.sport).sort()).toEqual(['course', 'muscu'])
    expect(runs(p).filter((s) => s.date < addDays(MON, 7)).map((s) => s.title)).toEqual(['10 km du samedi', '10 × 400 m', '10 km du samedi'])
    expect(muscu(p).filter((s) => s.date < addDays(MON, 7))).toHaveLength(2)
  })

  it('« 2 fois par semaine » en rotation : fractionné → EF', () => {
    const p = mk({ runPlanning: { mode: 'rotation', days: [1, 5], order: [VMA10.id, TENK.id] } })
    const wk = runs(p).filter((s) => s.date < addDays(MON, 14))
    expect(wk.map((s) => weekday(s.date))).toEqual([1, 5, 1, 5])
    expect(wk.map((s) => s.title)).toEqual(['10 × 400 m', '10 km du samedi', '10 × 400 m', '10 km du samedi'])
  })

  it('une séance de fractionné perso garde ses blocs (comparaison aux tours de la montre)', () => {
    const p = mk({ runPlanning: fixed({ 1: VMA10 }) })
    const s = runs(p)[0]
    expect(s.kind).toBe('vma')
    expect(s.templateId).toBe(VMA10.id)
    expect(s.run!.blocks[0]).toMatchObject({ reps: 10, meters: 400, recSec: 60 })
    expect(s.run!.blocks[0].paceSec).toBeCloseTo(librePaces(p.libre!).vmaPace)
  })

  it('les allures de la montre sont prioritaires sur la VMA saisie', () => {
    const p0 = mk({ runPlanning: fixed({ 1: VMA10 }), manualVma: 13 })
    expect(librePaces(p0.libre!).source).toBe('manuel')
    const p = syncFree(p0, MON, { watchVma: 16 })
    expect(librePaces(p.libre!).source).toBe('montre')
    expect(runs(p)[0].run!.blocks[0].paceSec).toBeCloseTo(computePaces(16, 'vma').vmaPace)
    // plus aucune sortie de montre : retour à la VMA saisie
    expect(librePaces(syncFree(p, MON, { watchVma: null }).libre!).source).toBe('manuel')
  })

  it('VMA de la montre : meilleure sortie récente d\'au moins 3 km, hors vélo et hors données aberrantes', () => {
    const r = (date: string, km: number, seconds: number, activityType: 'route' | 'velo' = 'route') => ({ startAt: `${date}T08:00:00`, km, seconds, activityType })
    const w = vmaFromWatch([
      r('2026-02-20', 10, 50 * 60), // 10 km en 50 min → VMA ≈ 13,3
      r('2026-02-25', 8, 48 * 60), // sortie facile
      r('2026-02-26', 40, 60 * 60, 'velo'),
      r('2026-02-27', 5, 5 * 60), // aberrant
      r('2025-06-01', 10, 38 * 60), // trop ancien
      r('2026-02-28', 2, 6 * 60), // trop court
    ], MON)
    expect(w?.vma).toBeCloseTo(13.3, 1)
    expect(w?.date).toBe('2026-02-20')
    expect(vmaFromWatch([], MON)).toBeUndefined()
  })

  it('avec un plan de course MIND, les séances de course perso ne sont pas planifiées (l\'un ou l\'autre)', () => {
    const p = mk({ runPlanning: fixed({ 1: VMA10 }) }, { programType: 'mixte', run: { ...BASE_Q.run, raceDate: '2026-05-24' } })
    expect(runs(p).some((s) => s.templateId)).toBe(false)
    expect(runs(p).length).toBeGreaterThan(0) // le plan MIND, lui, est là
    // une sortie en plus reste possible à la main
    const { program, sessionId } = withExtraSession(p, MON, { templateId: VMA10.id })
    expect(allSessions(program).find((s) => s.id === sessionId)).toMatchObject({ sport: 'course', extra: true, kind: 'vma' })
  })

  it('supprimer une sortie du planning ne retire pas la muscu du même jour', () => {
    const p = mk({ runPlanning: fixed({ 0: TENK }), runRemoved: [MON] })
    expect(allSessions(p).filter((s) => s.date === MON).map((s) => s.sport)).toEqual(['muscu'])
  })

  it('préréglages par type et calcul de la séance', () => {
    const paces = computePaces(15, 'vma')
    const fart = runPlanFromTemplate(runPreset('fartlek'), paces)
    expect(fart.blocks[0]).toMatchObject({ reps: 10, seconds: 60 })
    const ef = runPlanFromTemplate(runPreset('ef'), paces)
    expect(ef.totalKm).toBe(8)
    expect(ef.warmup).toBe('')
    const cotes = runPlanFromTemplate(runPreset('cotes'), paces)
    expect(cotes.blocks[0].paceSec).toBeUndefined()
  })
})

describe('plans de course MIND : 5 km, sans date, garder la forme', () => {
  const runQ = (run: Partial<Questionnaire['run']>): Questionnaire => ({
    ...BASE_Q, programType: 'course', runSessions: 3, startDate: MON, run: { ...BASE_Q.run, ...run },
  })

  it('5 km avec date : préparation et course de 5 km', () => {
    const p = generateProgram(runQ({ distance: '5k', raceDate: addDays(MON, 7 * 6 + 6) }), { now: MON })
    expect(DIST_LABEL['5k']).toBe('5 km')
    const race = allSessions(p).find((s) => s.kind === 'course')!
    expect(race.title).toBe('Course : 5 km')
    expect(race.run!.totalKm).toBe(5)
    expect(p.raceDistance).toBe('5k')
  })

  it('distance sans date : durée idéale, terminée par une course test en solo', () => {
    const p = generateProgram(runQ({ distance: '10k', raceDate: '' }), { now: MON })
    expect(p.weeks).toHaveLength(10)
    expect(p.raceDate).toBeUndefined()
    const test = allSessions(p).find((s) => s.kind === 'course')!
    expect(test.title).toBe('Course test : 10 km')
    expect(test.date >= p.weeks[9].startDate).toBe(true)
    expect(test.note).toMatch(/seul/)
  })

  it('garder la forme : 8 semaines sans course, volume stable, une seule séance rythmée', () => {
    const p = generateProgram(runQ({ forme: true, raceDate: '', weeklyKm: 20 }), { now: MON })
    expect(p.weeks).toHaveLength(8)
    expect(p.raceDate).toBeUndefined()
    expect(p.raceDistance).toBeUndefined()
    const all = allSessions(p)
    expect(all.some((s) => s.kind === 'course')).toBe(false)
    expect(p.weeks.every((w) => w.phase === 'Base')).toBe(true)
    for (const w of p.weeks) {
      const q = w.sessions.filter((s) => ['vma', 'seuil', 'specifique', 'cotes', 'fartlek'].includes(s.kind))
      expect(q.length).toBeLessThanOrEqual(1)
      const km = w.sessions.reduce((a, s) => a + (s.run?.totalKm ?? 0), 0)
      expect(km).toBeLessThanOrEqual(26)
    }
    expect(p.warnings.some((w) => w.code === 'prepa_trop_courte')).toBe(false)
    // le cycle suivant reste un plan de course
    expect(nextStrengthCycle(p, addDays(MON, 56)).type).toBe('course')
  })

  it('mode libre + plan MIND « garder la forme » : un nouveau cycle repart quand le précédent est fini', () => {
    const q: Questionnaire = { ...BASE_Q, mode: 'libre', programType: 'mixte', runSessions: 3, run: { ...BASE_Q.run, forme: true, raceDate: '' } }
    const p = newLibreProgram(q, { clientId: 'c1', now: MON })
    const later = addDays(MON, 7 * 9)
    const next = syncFree(p, later)
    expect(allSessions(next).some((s) => s.sport === 'course' && s.date >= later)).toBe(true)
  })
})
