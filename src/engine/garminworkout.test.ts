// Séance MIND → séance Garmin : type par type, avec la règle de la course facile à la sensation (aucune allure chiffrée).
import { describe, expect, it } from 'vitest'
import { cleanWanted, type GarminNode, type GarminStep, type GarminWorkout } from '../../shared/garmin/training.ts'
import { allSessions } from './adapt'
import { P_MARATHON } from './fixtures'
import { EASY_HR_FLOOR_PCT, EASY_HR_MAX_PCT, garminWorkoutOf, leadingMinutes, wantedWorkouts } from './garminworkout'
import { generateProgram } from './program'
import { buildRunWeek, computePaces, PACE_TOLERANCE } from './running'
import type { RunPlan, Session } from './types'

const START = '2026-01-05'
const prog = generateProgram({ ...P_MARATHON, startDate: START }, { clientId: 'c1', now: START })
const runs = allSessions(prog).filter((s) => s.sport === 'course' && s.run)
const MAX_HR = 190
const paces = computePaces(15, 'vma')

/** Toutes les étapes, répétitions comprises. */
const flat = (nodes: GarminNode[]): GarminStep[] => nodes.flatMap((n) => (n.type === 'WorkoutRepeatStep' ? flat(n.steps) : [n]))
const steps = (w: GarminWorkout | null) => flat(w!.steps)
const speed = (secPerKm: number) => Math.round((1000 / secPerKm) * 1000) / 1000
const find = (kind: string, pred: (s: Session) => boolean = () => true) => runs.find((s) => s.kind === kind && pred(s))!

/** Semaine de développement : VMA et seuil (programme marathon : pas de séance « cotes », « fartlek » ni « test » partout). */
const week = (phase: 'Base' | 'Développement', withTest = false, n = 5) => buildRunWeek({
  distance: '10k', level: 'intermediaire', paces, phase, weekInPhase: 1, sessions: n, maxMinutes: 90, withTest, isFirstWeek: withTest,
  volume: { week: 3, phase, light: false, km: 45, longKm: 14 },
})

describe('séance MIND → séance Garmin', () => {
  it('EF et récup : jamais d\'allure, seulement un plafond de FC tiré de la FC max (EF 80 %, récup 70 %), pas de plancher réel', () => {
    for (const kind of ['ef', 'recup'] as const) {
      const s = week('Développement').find((x) => x.kind === kind)!
      const w = garminWorkoutOf(s, { maxHr: MAX_HR })!
      const all = steps(w)
      expect(all.some((x) => x.targetType === 'PACE')).toBe(false)
      const run = all.find((x) => x.intensity === 'ACTIVE')!
      const hi = EASY_HR_MAX_PCT[kind]
      expect(run).toMatchObject({ durationType: 'DISTANCE', durationValueType: 'METER', durationValue: s.run!.blocks[0].meters, targetType: 'HEART_RATE', targetValueLow: Math.round((EASY_HR_FLOOR_PCT / 100) * MAX_HR), targetValueHigh: Math.round((hi / 100) * MAX_HR), description: 'À l\'aise, en pouvant parler' })
    }
    // EF à 190 de FC max : plafond 152 bpm ; le bas (95) n'est là que parce que Garmin l'exige, jamais atteint en courant
    expect(steps(garminWorkoutOf(find('ef'), { maxHr: 190 })).find((x) => x.intensity === 'ACTIVE')).toMatchObject({ targetValueLow: 95, targetValueHigh: 152 })
  })

  it('sans FC max : aucune cible du tout sur une sortie facile', () => {
    for (const s of runs.filter((x) => x.kind === 'ef' || x.kind === 'recup' || (x.kind === 'longue' && x.run!.blocks.length === 1))) {
      expect(steps(garminWorkoutOf(s)).every((x) => x.targetType === 'OPEN')).toBe(true)
    }
  })

  it('aucune sortie facile du plan n\'a d\'allure chiffrée, quelle que soit la séance', () => {
    for (const s of runs) {
      const w = garminWorkoutOf(s, { maxHr: MAX_HR })
      if (!w) continue
      for (const x of steps(w)) if (x.description === 'À l\'aise, en pouvant parler') expect(x.targetType).not.toBe('PACE')
      // échauffement, récupérations et retour au calme : à la sensation
      for (const x of steps(w)) if (['WARMUP', 'RECOVERY', 'COOLDOWN'].includes(x.intensity)) expect(x.targetType).toBe('OPEN')
    }
  })

  it('sortie longue spécifique : partie facile sans allure, partie rapide à l\'allure marathon ± 5 s/km', () => {
    const s = find('longue', (x) => x.run!.blocks.length > 1)
    const [facile, rapide] = steps(garminWorkoutOf(s, { maxHr: MAX_HR }))
    expect(facile.targetType).toBe('HEART_RATE')
    const p = Math.round(s.run!.blocks[1].paceSec!)
    expect(rapide).toMatchObject({ durationType: 'DISTANCE', durationValue: s.run!.blocks[1].meters, targetType: 'PACE', targetValueLow: speed(p + PACE_TOLERANCE), targetValueHigh: speed(p - PACE_TOLERANCE) })
  })

  it('VMA : échauffement, N × (fraction à l\'allure ± 5 s + récup sans cible), retour au calme', () => {
    const s = find('vma')
    const b = s.run!.blocks[0]
    const w = garminWorkoutOf(s, { maxHr: MAX_HR })!
    expect(w.steps.map((n) => n.type === 'WorkoutRepeatStep' ? 'repeat' : n.intensity)).toEqual(['WARMUP', 'repeat', 'COOLDOWN'])
    expect(w.steps[0]).toMatchObject({ durationType: 'TIME', durationValue: s.run!.warmMin! * 60, targetType: 'OPEN' })
    const rep = w.steps[1]
    if (rep.type !== 'WorkoutRepeatStep') throw new Error('répétition attendue')
    expect(rep).toMatchObject({ repeatType: 'REPEAT_UNTIL_STEPS_CMPLT', repeatValue: b.reps, skipLastRestStep: true })
    const p = Math.round(b.paceSec!)
    expect(rep.steps[0]).toMatchObject({ intensity: 'INTERVAL', durationType: 'DISTANCE', durationValue: b.meters, targetType: 'PACE', targetValueLow: speed(p + 5), targetValueHigh: speed(p - 5) })
    expect(rep.steps[1]).toMatchObject({ intensity: 'RECOVERY', durationType: 'TIME', durationValue: b.recSec, targetType: 'OPEN', description: 'trot' })
    expect(w.steps[2]).toMatchObject({ durationType: 'TIME', durationValue: s.run!.coolMin! * 60, targetType: 'OPEN' })
    expect(w.workoutName).toBe(`MIND · Fractionné VMA · ${b.label}`)
    expect(w.workoutSourceId).toBe(s.id)
  })

  it('seuil : fractions en temps, avec l\'allure seuil', () => {
    const s = week('Développement').find((x) => x.kind === 'seuil')!
    const rep = garminWorkoutOf(s)!.steps[1]
    if (rep.type !== 'WorkoutRepeatStep') throw new Error('répétition attendue')
    expect(rep.steps[0]).toMatchObject({ intensity: 'INTERVAL', durationType: 'TIME', durationValue: s.run!.blocks[0].seconds, targetType: 'PACE' })
  })

  it('côtes et fartlek : côtes sans cible ; fartlek, allure seulement sur la partie rapide', () => {
    const base = [...week('Base'), ...buildRunWeek({ distance: '10k', level: 'intermediaire', paces, phase: 'Base', weekInPhase: 0, sessions: 4, maxMinutes: 90, withTest: false, isFirstWeek: false, volume: { week: 1, phase: 'Base', light: false, km: 40, longKm: 12 } })]
    const cotes = base.find((x) => x.kind === 'cotes')!
    expect(steps(garminWorkoutOf(cotes)).every((x) => x.targetType === 'OPEN')).toBe(true)
    expect(steps(garminWorkoutOf(cotes)).find((x) => x.intensity === 'INTERVAL')).toMatchObject({ durationType: 'TIME', durationValue: 30, description: 'En côte' })
    const fartlek = base.find((x) => x.kind === 'fartlek')!
    const f = steps(garminWorkoutOf(fartlek))
    expect(f.find((x) => x.intensity === 'INTERVAL')!.targetType).toBe('PACE')
    expect(f.find((x) => x.intensity === 'RECOVERY')).toMatchObject({ targetType: 'OPEN', description: 'lent' })
  })

  it('séance test : 6 minutes sans cible (effort maximal)', () => {
    const s = week('Base', true).find((x) => x.kind === 'test')!
    const all = steps(garminWorkoutOf(s))
    expect(all.map((x) => x.intensity)).toEqual(['WARMUP', 'INTERVAL', 'COOLDOWN'])
    expect(all[1]).toMatchObject({ durationType: 'TIME', durationValue: 360, targetType: 'OPEN' })
  })

  it('jour de course, musculation, course libre vide : rien n\'est envoyé', () => {
    const base = find('ef')
    expect(garminWorkoutOf({ ...base, kind: 'course' })).toBeNull()
    expect(garminWorkoutOf({ ...base, sport: 'muscu', kind: 'fullbody', run: undefined })).toBeNull()
    expect(garminWorkoutOf({ ...base, extra: true, run: { warmup: '', blocks: [], cooldown: '', totalKm: 0, estMinutes: 0 } })).toBeNull()
  })

  it('anciens plans sans durée chiffrée : échauffement et retour au calme lus dans la consigne', () => {
    expect(leadingMinutes('15 min d\'allure facile, puis 3 accélérations.')).toBe(15)
    expect(leadingMinutes('Démarre en douceur, les 5 premières minutes très tranquilles.')).toBeUndefined()
    const s = find('vma')
    const old: RunPlan = { ...s.run!, warmMin: undefined, coolMin: undefined, warmup: '20 min d\'allure facile.', cooldown: '8 min de trot.' }
    const w = garminWorkoutOf({ ...s, run: old })!
    expect(w.steps[0]).toMatchObject({ intensity: 'WARMUP', durationValue: 1200 })
    expect(w.steps.at(-1)).toMatchObject({ intensity: 'COOLDOWN', durationValue: 480 })
  })

  it('consignes sans durée (footing) : dans la description de la séance', () => {
    const w = garminWorkoutOf(find('ef'))!
    expect(w.description).toContain('Démarre en douceur')
    expect(w.steps).toHaveLength(1)
  })

  it('séance en étapes (modèle) : chaque objectif est gardé, répétition imbriquée, Lap = sans durée', () => {
    const s: Session = { ...find('ef'), kind: 'vma', title: 'Pyramide', run: { warmup: '', blocks: [{ label: 'x', meters: 400 }], cooldown: '', totalKm: 8, estMinutes: 50, steps: [
      { id: 'a', kind: 'echauffement', duration: { type: 'lap' }, target: { type: 'aucune' } },
      { id: 'r', kind: 'repetition', times: 3, steps: [
        { id: 'b', kind: 'course', duration: { type: 'distance', meters: 400 }, target: { type: 'allure', from: 230, to: 220 } },
        { id: 'c', kind: 'recup', duration: { type: 'temps', seconds: 90 }, target: { type: 'aucune' }, note: 'marche' },
        { id: 'r2', kind: 'repetition', times: 2, steps: [{ id: 'd', kind: 'course', duration: { type: 'temps', seconds: 30 }, target: { type: 'cadence', from: 180, to: 175 } }] },
      ] },
      { id: 'e', kind: 'course', duration: { type: 'distance', meters: 2000 }, target: { type: 'zone', zone: 2 } },
      { id: 'f', kind: 'retour', duration: { type: 'temps', seconds: 600 }, target: { type: 'fc', from: 120, to: 140 } },
    ] } }
    const w = garminWorkoutOf(s, { maxHr: 200 })!
    expect(w.steps[0]).toMatchObject({ intensity: 'WARMUP', durationType: 'OPEN', targetType: 'OPEN', stepOrder: 1 })
    const r = w.steps[1]
    if (r.type !== 'WorkoutRepeatStep') throw new Error('répétition attendue')
    expect(r).toMatchObject({ repeatValue: 3, skipLastRestStep: false, stepOrder: 2 })
    expect(r.steps[0]).toMatchObject({ intensity: 'INTERVAL', targetType: 'PACE', targetValueLow: speed(230), targetValueHigh: speed(220), stepOrder: 3 })
    expect(r.steps[1]).toMatchObject({ intensity: 'RECOVERY', description: 'marche', stepOrder: 4 })
    expect(r.steps[2]).toMatchObject({ type: 'WorkoutRepeatStep', repeatValue: 2, stepOrder: 5 })
    expect(w.steps[2]).toMatchObject({ intensity: 'ACTIVE', targetType: 'HEART_RATE', targetValueLow: 140, targetValueHigh: 160, stepOrder: 7 })
    expect(w.steps[3]).toMatchObject({ intensity: 'COOLDOWN', targetType: 'HEART_RATE', targetValueLow: 120, targetValueHigh: 140 })
    expect(w.workoutName).toBe('MIND · Pyramide')
  })
})

describe('séances des 7 prochains jours', () => {
  const today = runs[3].date
  const window = (from: string) => runs.filter((s) => s.date >= from && s.date <= new Date(Date.parse(from) + 6 * 86400000).toISOString().slice(0, 10))

  it('courses prévues ou faites de la fenêtre, dans l\'ordre ; sautées, manquées et passées exclues', () => {
    const inWin = window(today)
    expect(inWin.length).toBeGreaterThan(1)
    const sessions = [...runs]
    const skipped = { ...inWin[0], status: 'sautee' as const }
    const done = { ...inWin[1], status: 'faite' as const }
    sessions.splice(sessions.indexOf(inWin[0]), 1, skipped)
    sessions.splice(sessions.indexOf(inWin[1]), 1, done)
    const w = wantedWorkouts(sessions, today, { maxHr: MAX_HR })
    expect(w.map((x) => x.sessionId)).toEqual(inWin.slice(1).filter((s) => s.kind !== 'course').map((s) => s.id))
    expect(w.every((x) => x.date >= today)).toBe(true)
    expect([...w].sort((a, b) => a.date.localeCompare(b.date))).toEqual(w)
  })

  it('tout ce que l\'app envoie est accepté tel quel par le serveur (sur tout le plan)', () => {
    for (const s of runs) {
      const w = wantedWorkouts([s], s.date, { maxHr: MAX_HR })
      if (!w.length) continue
      expect(cleanWanted(JSON.parse(JSON.stringify(w)), s.date)).toEqual(w)
    }
  })
})
