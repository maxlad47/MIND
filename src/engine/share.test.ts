// Filtres de partage : lignes d'allure, filtres proposés, cycle et record.
import { describe, expect, it } from 'vitest'
import { runRecords } from './records'
import { availableFilters, buildShareData, cycleOf, fastestRow, paceRows, recordOf } from './share'
import type { ImportedRun, Program, Session } from './types'

const km = (paces: number[]) => paces.map((p) => ({ km: 1, seconds: p, avgPaceSec: p }))
const sess = (o: Partial<Session> = {}): Session => ({ id: 's1', weekN: 1, date: '2026-12-06', sport: 'course', kind: 'longue', title: 'Sortie longue', status: 'faite', estMinutes: 90, ...o })
const week = (n: number, startDate: string, ids: string[] = []) => ({ n, startDate, phase: n < 3 ? 'Base' : 'Développement', light: false, sessions: ids.map((id) => sess({ id })) }) as Program['weeks'][number]
const prog = (o: Partial<Program> = {}): Program => ({
  id: 'p', clientId: 'c', type: 'course', goal: 'mixte', priority: 'course', startDate: '2026-11-16', status: 'actif', warnings: [], cycle: 1, createdAt: '',
  weeks: [week(1, '2026-11-16'), week(2, '2026-11-23'), week(3, '2026-11-30', ['s1']), week(4, '2026-12-07')],
  raceDate: '2027-01-12', raceDistance: 'semi', q: {} as Program['q'], ...o,
}) as Program

describe('lignes d\'allure', () => {
  it('une ligne par km, le bout restant en dernier', () => {
    const { rows, step } = paceRows([...km([330, 320, 325]), { km: 0.2, seconds: 68, avgPaceSec: 340 }])
    expect(step).toBe(1)
    expect(rows.map((r) => r.label)).toEqual(['1', '2', '3', '0,2'])
    expect(rows[3]).toEqual({ label: '0,2', paceSec: 340, partial: true })
    expect(fastestRow(rows)).toBe(1)
  })

  it('au-delà de 20 lignes, regroupées par 5 km', () => {
    const { rows, step } = paceRows([...km(Array(21).fill(300)), { km: 0.1, seconds: 30, avgPaceSec: 300 }])
    expect(step).toBe(5)
    expect(rows.map((r) => r.label)).toEqual(['5', '10', '15', '20', '21', '0,1'])
    expect(rows[4].partial).toBe(true) // tranche incomplète (1 km)
    expect(rows[0].paceSec).toBe(300)
  })

  it('le km le plus rapide ignore le bout restant, même s\'il est plus rapide', () => {
    expect(fastestRow([{ label: '1', paceSec: 330 }, { label: '0,3', paceSec: 250, partial: true }])).toBe(0)
  })
})

describe('filtres proposés', () => {
  const base = { km: 10, seconds: 3000, kind: 'Endurance', session: sess(), records: [] }
  it('saisie sans temps par km : ni colonne ni tableau', () => {
    expect(availableFilters(buildShareData(base))).toEqual(['pile', 'bandeau'])
  })
  it('avec temps par km, cycle et record : les 6 filtres', () => {
    const run = { id: 'r1', clientId: 'c', source: 'garmin', externalId: 'e', startAt: '2026-12-06T09:00:00', km: 10, seconds: 2900, avgPaceSec: 290, activityType: 'route', status: 'rattachee', splits: km(Array(10).fill(290)) } as ImportedRun
    const records = runRecords({ runs: [run], sessions: [], manual: [] })
    const d = buildShareData({ ...base, seconds: 2900, splits: run.splits, program: prog(), records, runId: 'r1' })
    expect(availableFilters(d)).toEqual(['pile', 'bandeau', 'colonne', 'tableau', 'cycle', 'record'])
    expect(d.record).toEqual({ label: 'Record 10 km', seconds: 2900 })
  })
})

describe('cycle', () => {
  it('semaine du plan, phase et jours avant la course', () => {
    expect(cycleOf(prog(), sess())).toEqual({ week: 3, weeks: 4, phase: 'Développement', race: 'Semi', daysLeft: 37 })
  })
  it('pas de cycle sans course datée, ni après la course', () => {
    expect(cycleOf(prog({ raceDate: undefined }), sess())).toBeUndefined()
    expect(cycleOf(prog({ raceDate: '2026-12-01' }), sess())).toBeUndefined()
  })
})

describe('record', () => {
  it('nouveau record avec l\'ancien chrono', () => {
    const run = (id: string, date: string, seconds: number) => ({ id, clientId: 'c', source: 'garmin', externalId: id, startAt: `${date}T09:00:00`, km: 10, seconds, avgPaceSec: seconds / 10, activityType: 'route', status: 'rattachee' }) as ImportedRun
    const lines = runRecords({ runs: [run('a', '2026-10-01', 2730), run('b', '2026-12-06', 2652)], sessions: [], manual: [] })
    expect(recordOf(lines, sess(), 'b')).toEqual({ label: 'Record 10 km', seconds: 2652, prev: 2730 })
    expect(recordOf(lines, sess({ id: 'autre' }), 'zzz')).toBeUndefined()
  })
  it("pas de « record » pour un premier 10 km pris au milieu d'une sortie longue", () => {
    const long = { id: 'l', clientId: 'c', source: 'garmin', externalId: 'l', startAt: '2026-12-06T09:00:00', km: 15, seconds: 15 * 400, avgPaceSec: 400, activityType: 'route', status: 'rattachee', splits: km(Array(15).fill(400)) } as ImportedRun
    expect(recordOf(runRecords({ runs: [long], sessions: [], manual: [] }), sess(), 'l')).toBeUndefined()
  })
})
