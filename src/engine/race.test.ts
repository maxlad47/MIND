import { describe, expect, it } from 'vitest'
import { P_MARATHON, P_MIXTE } from './fixtures'
import { generateProgram, nextStrengthCycle } from './program'
import { addRecovery, raceStrategy } from './race'
import { addDays } from './utils'

describe('stratégie du jour de course', () => {
  it('10 km à 5:00 : départ à 5:03 sur 2 km, puis l\'allure, fin libre ; pas de gel', () => {
    const s = raceStrategy('10k', 300)
    expect(s.segments.map((x) => x.label)).toEqual(['km 1 à 2', 'km 3 à 8', 'km 9 à l\'arrivée'])
    expect(s.segments[0].paceSec).toBe(303)
    expect(s.segments[1].paceSec).toBe(300)
    expect(s.segments[2].paceSec).toBeUndefined()
    expect(s.gels).toEqual([])
    expect(s.checklist.some((c) => c.includes('Glucides'))).toBe(false)
  })
  it('semi en 1:45 (4:59/km) : gels à 35 et 70 min, glucides la veille', () => {
    const s = raceStrategy('semi', 105 * 60 / 21.0975)
    expect(s.gels.map((g) => g.minute)).toEqual([35, 70])
    expect(s.gels[0].km).toBe(7)
    expect(s.checklist.some((c) => c.includes('Glucides'))).toBe(true)
  })
  it('marathon en 3:30 : un gel toutes les 35 min, jamais dans le dernier quart d\'heure', () => {
    const s = raceStrategy('marathon', 210 * 60 / 42.195)
    expect(s.gels.map((g) => g.minute)).toEqual([35, 70, 105, 140, 175])
    expect(s.segments[0].label).toBe('km 1 à 10')
    expect(s.segments[0].paceSec! - s.paceSec).toBe(5)
  })
  it('5 km : départ prudent sur le premier km seulement', () => {
    expect(raceStrategy('5k', 270).segments.map((x) => x.label)).toEqual(['km 1', 'km 2 à 4', 'km 5 à l\'arrivée'])
  })
})

describe('récupération après la course', () => {
  const gen = (q: Parameters<typeof generateProgram>[0]) => generateProgram(q, { now: '2026-01-05', clientId: 'c1' })
  it('marathon : 3 jours de repos, puis des footings courts un jour sur deux, sans qualité, sur 14 jours', () => {
    const p = gen(P_MARATHON)
    const r = addRecovery(p)!
    const rec = r.weeks.flatMap((w) => w.sessions).filter((s) => s.recovery)
    expect(rec.length).toBeGreaterThan(2)
    expect(rec.every((s) => s.kind === 'recup' && s.date > addDays(p.raceDate!, 3) && s.date <= addDays(p.raceDate!, 14))).toBe(true)
    expect(rec.every((s) => s.run!.blocks.every((b) => b.easy))).toBe(true)
    const dates = rec.map((s) => s.date).sort()
    for (let i = 1; i < dates.length; i++) expect(dates[i] > addDays(dates[i - 1], 1)).toBe(true)
    expect(rec[0].estMinutes).toBeLessThanOrEqual(22)
    expect(Math.max(...rec.map((s) => s.estMinutes))).toBeLessThanOrEqual(42)
    expect(r.weeks.some((w) => w.phase === 'Récupération')).toBe(true)
    // une seule fois
    expect(addRecovery(r)).toBeUndefined()
  })
  it('pas de récupération sans course datée', () => {
    expect(addRecovery(gen({ ...P_MARATHON, run: { ...P_MARATHON.run, raceDate: '' } }))).toBeUndefined()
  })
  it('cycle suivant après une course : « Garder la forme », VMA du plan, même accompagnement', () => {
    const p = gen(P_MIXTE)
    p.paces = { ...p.paces!, vma: p.paces!.vma + 0.5 }
    const next = nextStrengthCycle(p, addDays(p.raceDate!, 14))
    expect(next.type).toBe(p.type)
    expect(next.q.run.forme).toBe(true)
    expect(next.q.run.vma).toBe(p.paces.vma)
  })
})
