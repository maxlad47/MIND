import { describe, expect, it } from 'vitest'
import type { ExerciseGroup, Session, SessionExercise } from './types'
import { warmupSets, warmupTargets } from './warmup'

const ex = (id: string, exerciseId: string): SessionExercise => ({ id, exerciseId, order: 0, sets: 3, repMin: 8, repMax: 10, rir: 2, restSec: 120, logs: [] })
const sess = (exercises: SessionExercise[], groups?: ExerciseGroup[]): Session => ({
  id: 's1', weekN: 1, date: '2026-03-02', sport: 'muscu', kind: 'fullbody', title: 'Test', status: 'prevue', estMinutes: 60, exercises, ...(groups ? { groups } : {}),
})

describe('séries d\'échauffement', () => {
  it('100 kg : barre × 10, 50 × 5, 70 × 3, 85 × 1', () => {
    expect(warmupSets(100)).toEqual([{ kg: 20, reps: 10, bar: true }, { kg: 50, reps: 5 }, { kg: 70, reps: 3 }, { kg: 85, reps: 1 }])
  })
  it('arrondi à 2,5 kg', () => {
    expect(warmupSets(82.5).map((s) => s.kg)).toEqual([20, 42.5, 57.5, 70])
  })
  it('charge légère : un palier égal à la barre est sauté', () => {
    expect(warmupSets(40).map((s) => s.kg)).toEqual([20, 27.5, 35])
  })
  it('sous 40 kg ou charge inconnue : pas d\'échauffement', () => {
    expect(warmupSets(35)).toEqual([])
    expect(warmupSets(undefined)).toEqual([])
  })
})

describe('exercices concernés', () => {
  it('le premier polyarticulaire à la barre de chaque mouvement, pas les haltères ni l\'isolation', () => {
    const s = sess([ex('a', 'squat_barre'), ex('b', 'squat_avant'), ex('c', 'dev_couche_barre'), ex('d', 'curl_barre_ez'), ex('e', 'dev_couche_halteres')])
    expect([...warmupTargets(s)]).toEqual(['a', 'c'])
  })
  it('un exercice dans un superset n\'en reçoit pas', () => {
    const s = sess([ex('a', 'dev_couche_barre'), ex('b', 'rowing_barre')], [{ id: 'g', kind: 'superset', exerciseIds: ['a', 'b'] } as ExerciseGroup])
    expect(warmupTargets(s).size).toBe(0)
  })
})
