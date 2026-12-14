import { describe, expect, it } from 'vitest'
import { raceStrategy } from './race'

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
