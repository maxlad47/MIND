// Records : meilleurs efforts d'une sortie, progression par distance, records de répétitions.
import { describe, expect, it } from 'vitest'
import { bestEfforts, liftEntries, liftRecords, repRecordsBeaten, runRecords, vmaFromRecord, type ManualRecord } from './records'
import type { ImportedRun, Session } from './types'

const run = (o: Partial<ImportedRun> & { km: number; seconds: number }): ImportedRun => ({
  id: `ir-${o.startAt ?? 'x'}-${o.km}`, clientId: 'c', source: 'garmin', externalId: 'e', startAt: '2026-11-01T08:00:00', avgPaceSec: o.seconds / o.km, activityType: 'route', status: 'rattachee', ...o,
})
const km = (paces: number[]) => paces.map((p) => ({ km: 1, seconds: p, avgPaceSec: p }))
const lift = (date: string, exerciseId: string, logs: [number, number][], id = `s-${date}`): Session => ({
  id, weekN: 1, date, sport: 'muscu', kind: 'fullbody', title: 'Séance', status: 'faite', estMinutes: 60,
  exercises: [{ id: 'se1', exerciseId, order: 0, sets: logs.length, repMin: 5, repMax: 8, rir: 2, restSec: 120, logs: logs.map(([kg, reps], i) => ({ n: i + 1, kg, reps, rir: 2, at: '' })) }],
})

describe('meilleurs efforts d\'une sortie', () => {
  it('une sortie de 5,03 km compte pour le 5 km, temps ramené à 5 km', () => {
    const e = bestEfforts({ km: 5.03, seconds: 1509 })
    expect(e['5k']).toEqual({ seconds: 1500, how: 'entiere' })
    expect(e['3k']).toBeUndefined()
  })

  it('le meilleur 5 km au milieu d\'une sortie de 12 km (kilomètres consécutifs)', () => {
    const splits = km([330, 330, 300, 290, 290, 295, 300, 330, 330, 330, 330, 330])
    const e = bestEfforts({ km: 12, seconds: splits.reduce((a, s) => a + s.seconds, 0), splits })
    expect(e['5k']).toEqual({ seconds: 300 + 290 + 290 + 295 + 300, how: 'troncon' })
    expect(e['3k']!.seconds).toBe(290 + 290 + 295)
    expect(e['10k']!.how).toBe('troncon')
    expect(e.semi).toBeUndefined()
  })

  it('semi dans une sortie de 25 km : 21 km entiers + la fraction du kilomètre suivant', () => {
    const splits = km(Array(25).fill(300))
    const e = bestEfforts({ km: 25, seconds: 7500, splits })
    expect(e.semi!.seconds).toBe(Math.round(21.0975 * 300))
  })

  it('allure irréaliste (vélo, GPS) : ignorée', () => {
    expect(bestEfforts({ km: 5, seconds: 600 })['5k']).toBeUndefined()
  })
})

describe('records de course', () => {
  it('progression : chaque record bat le précédent ; « fait comme prévu » et vélo ne comptent pas', () => {
    const lines = runRecords({
      runs: [
        run({ startAt: '2026-09-01T08:00:00', km: 5, seconds: 1560 }),
        run({ startAt: '2026-10-01T08:00:00', km: 5, seconds: 1600 }), // plus lent : pas un record
        run({ startAt: '2026-11-01T08:00:00', km: 5, seconds: 1490 }),
        run({ startAt: '2026-11-10T08:00:00', km: 5, seconds: 1300, asPlanned: true }),
        run({ startAt: '2026-11-11T08:00:00', km: 5, seconds: 1250, activityType: 'velo' }),
      ],
      sessions: [], manual: [],
    })
    const five = lines.find((l) => l.distance === '5k')!
    expect(five.history.map((h) => h.seconds)).toEqual([1560, 1490])
    expect(five.best!.date).toBe('2026-11-01')
  })

  it('un chrono saisi à la main (course officielle) bat les sorties', () => {
    const manual: ManualRecord[] = [{ id: 'rk1', clientId: 'c', sport: 'course', date: '2026-06-01', distance: 'marathon', seconds: 3 * 3600 + 30 * 60, official: true }]
    const m = runRecords({ runs: [], sessions: [], manual }).find((l) => l.distance === 'marathon')!
    expect(m.best).toMatchObject({ how: 'manuel', official: true, manualId: 'rk1' })
  })

  it('VMA d\'après un record : 10 km en 45:00 → 14,8 km/h', () => {
    expect(vmaFromRecord('10k', 2700)).toBe(14.8)
  })
})

describe('records de musculation', () => {
  const sessions = [
    lift('2026-10-01', 'dev_couche_barre', [[80, 10], [90, 5], [95, 3]]),
    lift('2026-10-15', 'dev_couche_barre', [[100, 1], [85, 8]]),
  ]
  it('1RM, 3RM, 5RM, 10RM : meilleure charge pour au moins N répétitions ; 1RM estimé (Epley)', () => {
    const r = liftRecords('dev_couche_barre', liftEntries(sessions, [], 'dev_couche_barre'))
    expect(r.rm[1]!.kg).toBe(100)
    expect(r.rm[3]!.kg).toBe(95)
    expect(r.rm[5]!.kg).toBe(90)
    expect(r.rm[10]!.kg).toBe(80)
    expect(r.e1rm!.value).toBe(107.7) // 85 × (1 + 8/30)
    expect(r.history.map((h) => h.date)).toEqual(['2026-10-01', '2026-10-15'])
  })

  it('une perf saisie à la main compte', () => {
    const manual: ManualRecord[] = [{ id: 'rk2', clientId: 'c', sport: 'muscu', date: '2026-01-01', exerciseId: 'dev_couche_barre', kg: 110, reps: 1 }]
    const r = liftRecords('dev_couche_barre', liftEntries(sessions, manual, 'dev_couche_barre'))
    expect(r.rm[1]).toMatchObject({ kg: 110, manualId: 'rk2' })
  })

  it('records battus par une séance : le plus de répétitions à charge égale ; rien pour une première séance', () => {
    const before = liftEntries(sessions, [], 'dev_couche_barre')
    const s = lift('2026-11-01', 'dev_couche_barre', [[100, 3], [82.5, 10]], 'new')
    expect(repRecordsBeaten(s, before, 'dev_couche_barre')).toEqual([{ n: 3, kg: 100 }, { n: 10, kg: 82.5 }])
    expect(repRecordsBeaten(s, [], 'dev_couche_barre')).toEqual([])
  })
})
