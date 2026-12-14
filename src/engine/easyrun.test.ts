// Course facile à la sensation : l'EF, la récup et la partie facile de la sortie longue n'affichent aucune allure.
import { describe, expect, it } from 'vitest'
import { allSessions } from './adapt'
import { P_MARATHON } from './fixtures'
import { generateProgram } from './program'
import { describeBlock, markEasyBlocks } from './running'
import { targetPaceOf } from './runs'
import type { RunPlan } from './types'

const START = '2026-01-05'
const prog = generateProgram({ ...P_MARATHON, startDate: START }, { clientId: 'c1', now: START })
const runs = allSessions(prog).filter((s) => s.sport === 'course' && s.run)

describe('course facile à la sensation', () => {
  it('EF et récup : aucun chiffre d\'allure, ni cible', () => {
    const easy = runs.filter((s) => s.kind === 'ef' || s.kind === 'recup')
    expect(easy.length).toBeGreaterThan(0)
    for (const s of easy) {
      const text = describeBlock(s.run!.blocks[0])
      expect(text).toMatch(/km à l'aise, en pouvant parler$/)
      expect(text).not.toMatch(/\d:\d{2}/)
      expect(targetPaceOf(s)).toBeUndefined()
      expect(s.estMinutes).toBeGreaterThan(0) // la durée reste estimée
    }
  })

  it('sortie longue spécifique : partie facile à la sensation, allure marathon chiffrée', () => {
    const spec = runs.find((s) => s.kind === 'longue' && s.run!.blocks.length > 1)!
    const [facile, allure] = spec.run!.blocks
    expect(describeBlock(facile)).not.toMatch(/\d:\d{2}/)
    expect(describeBlock(allure)).toMatch(/\d:\d{2}/)
    expect(targetPaceOf(spec)).toBe(allure.paceSec)
  })

  it('échauffement des séances de qualité sans allure chiffrée', () => {
    for (const s of runs.filter((x) => ['vma', 'seuil', 'specifique'].includes(x.kind))) expect(s.run!.warmup).not.toMatch(/\/km/)
  })

  it('plans générés avant : blocs faciles marqués, échauffement nettoyé, fractions intactes', () => {
    const old: RunPlan = { warmup: "20 min d'allure facile (5:24/km), puis 3 accélérations de 20 secondes.", cooldown: '', totalKm: 13, estMinutes: 70,
      blocks: [{ label: 'Endurance fondamentale', meters: 13000, paceSec: 324 }, { label: '6 × 1000 m', meters: 1000, reps: 6, paceSec: 230 }] }
    expect(markEasyBlocks(old)).toBe(true)
    expect(old.blocks[0].easy).toBe(true)
    expect(old.blocks[1].easy).toBeUndefined()
    expect(old.warmup).toBe("20 min d'allure facile, puis 3 accélérations de 20 secondes.")
    expect(markEasyBlocks(old)).toBe(false) // idempotent
  })
})
