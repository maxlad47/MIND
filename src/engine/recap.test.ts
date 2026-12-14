import { describe, expect, it } from 'vitest'
import { buildRecap, periodOf } from './recap'
import type { Session } from './types'

const run = (date: string, km: number, status: Session['status'] = 'faite'): Session => ({
  id: `r${date}`, weekN: 1, date, sport: 'course', kind: 'ef', title: 'EF', status, estMinutes: 40,
  ...(status === 'faite' ? { runLog: { km, seconds: km * 330, feeling: 4, comment: '', source: 'garmin' as const, at: date } } : {}),
})
const lift = (date: string): Session => ({
  id: `m${date}`, weekN: 1, date, sport: 'muscu', kind: 'fullbody', title: 'Full body', status: 'faite', estMinutes: 60,
  exercises: [{ id: 'e', exerciseId: 'squat_barre', order: 0, sets: 3, repMin: 8, repMax: 10, rir: 2, restSec: 120, logs: [1, 2, 3].map((n) => ({ n, kg: 80, reps: 8, rir: 2, at: date })) }],
})

describe('bilan du mois et de l\'année', () => {
  it('périodes : mois en cours jusqu\'à aujourd\'hui, mois dernier entier, année', () => {
    expect(periodOf('mois', '2026-12-14')).toEqual({ from: '2026-12-01', to: '2026-12-14', label: 'Décembre 2026' })
    expect(periodOf('mois-1', '2026-12-14')).toEqual({ from: '2026-11-01', to: '2026-11-30', label: 'Novembre 2026' })
    expect(periodOf('mois-1', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31', label: 'Décembre 2025' })
    expect(periodOf('mois-1', '2026-03-05').to).toBe('2026-02-28')
    expect(periodOf('annee', '2026-12-14')).toEqual({ from: '2026-01-01', to: '2026-12-14', label: '2026' })
  })
  it('km, séances, séries, régularité et records de la période', () => {
    const sessions = [run('2026-11-03', 10), run('2026-11-10', 21.1), run('2026-11-12', 0, 'manquee'), lift('2026-11-04'), run('2026-12-02', 8)]
    const r = buildRecap({
      sessions, today: '2026-12-14', period: 'mois-1', liftRecords: [{ date: '2026-11-04', exerciseId: 'squat_barre' }, { date: '2026-11-04', exerciseId: 'squat_barre' }, { date: '2026-11-06', exerciseId: 'dev_couche_barre' }, { date: '2026-10-01', exerciseId: 'souleve_terre' }],
      runRecords: [{ distance: 'semi', best: { distance: 'semi', seconds: 6000, date: '2026-11-10', how: 'sortie' } as never, history: [] }],
    })
    expect(r).toMatchObject({ runKm: 31.1, runs: 2, longestKm: 21.1, strength: 1, sets: 3, done: 3, planned: 4, activeWeeks: 2 })
    expect(r.records).toEqual(['Record Semi-marathon', 'Records muscu sur 2 mouvements'])
  })
})
