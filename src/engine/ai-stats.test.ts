// Aucune donnée de montre vers l'IA, même agrégée : les km d'une sortie Garmin / Google / .fit ne comptent pas dans les stats envoyées.
import { describe, expect, it } from 'vitest'
import { weekStats, weekStatsForAI } from './adapt'
import type { Program } from './types'

const run = (source: string, km: number) => ({ id: source + km, status: 'faite', sport: 'course', runLog: { km, seconds: km * 300, feeling: 6, comment: '', source, at: '2026-01-05' } })
const p = { weeks: [{ n: 1, sessions: [run('garmin', 10), run('google', 8), run('fit', 6), run('manuel', 5), { id: 'm', status: 'prevue', sport: 'muscu', exercises: [] }] }] } as unknown as Program

describe('stats pour l\'IA', () => {
  it('retire les séances remplies par une montre', () => {
    expect(weekStats(p, 1).km).toBe(29)
    const ai = weekStatsForAI(p, 1)
    expect(ai.km).toBe(5)
    expect(ai.done).toBe(1)
    expect(ai.planned).toBe(2)
    expect(p.weeks[0].sessions).toHaveLength(5) // le programme n'est pas modifié
  })
})
