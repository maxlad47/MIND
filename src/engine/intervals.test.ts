// Fractionné : structure retrouvée à partir des tours (bouton Lap, tour au km, entraînement programmé), nom, synthèse, score face au plan.
import { describe, expect, it } from 'vitest'
import { analyzeIntervals, checkPlan, fmtRec, paceGapOf, respectOfScore, roundDistance } from './intervals'
import type { ImportedLap, LapRole, RunBlock, Session } from './types'

const lap = (meters: number, pace: number, o: { hr?: number; role?: LapRole; seconds?: number } = {}): ImportedLap => ({
  meters, seconds: o.seconds ?? Math.round((meters / 1000) * pace), avgPaceSec: meters ? pace : 0, ...(o.hr ? { avgHr: o.hr } : {}), ...(o.role ? { role: o.role } : {}),
})
const km = (pace: number, hr?: number) => lap(1000, pace, { hr })

/** 3 km d'échauffement, 10 × 400 m (récup 1 min, en trottinant), 3 km de retour au calme : bouton Lap. */
const tenBy400 = (paces: number[] = Array(10).fill(240), recSec = 60) => [
  lap(3000, 330),
  ...paces.flatMap((p, i) => (i < paces.length - 1 ? [lap(400, p), lap(150, (recSec / 150) * 1000)] : [lap(400, p)])),
  lap(3000, 340),
]

const session = (blocks: RunBlock[]): Session => ({
  id: 's', weekN: 1, date: '2026-12-01', sport: 'course', kind: 'vma', title: 'Fractionné', status: 'prevue', estMinutes: 60,
  run: { warmup: '', cooldown: '', totalKm: 10, estMinutes: 60, blocks },
})

describe('fractionné au bouton Lap', () => {
  it('10 × 400 m, récup 1\'00 : échauffement, fractions, récups, retour au calme', () => {
    const a = analyzeIntervals(tenBy400())!
    expect(a.source).toBe('tours')
    expect(a.label).toBe('10 × 400 m')
    expect(a.recLabel).toBe('récup 1\'00')
    expect(a.reps).toHaveLength(10)
    expect(a.recoveries).toHaveLength(9)
    expect(a.warmup!.meters).toBe(3000)
    expect(a.cooldown!.meters).toBe(3000)
    expect(a.avgPaceSec).toBe(240)
    expect(a.summary).toBe('Régulier : ±0 s autour de 4:00 /km')
  })
  it('distances GPS arrondies (392 m → 400 m)', () => {
    expect(roundDistance(392)).toBe(400)
    expect(roundDistance(1012)).toBe(1000)
    expect(roundDistance(700)).toBe(700)
    expect(fmtRec(75)).toBe('1\'15')
    expect(fmtRec(45)).toBe('45 s')
  })
  it('récup sur place (tour sans distance)', () => {
    const laps = [lap(2000, 330), lap(400, 240), lap(0, 0, { seconds: 90 }), lap(400, 242), lap(0, 0, { seconds: 90 }), lap(400, 241), lap(2000, 340)]
    const a = analyzeIntervals(laps)!
    expect(a.label).toBe('3 × 400 m')
    expect(a.recLabel).toBe('récup 1\'30 sur place')
  })
  it('baisse en fin de séance', () => {
    const a = analyzeIntervals(tenBy400([236, 237, 236, 240, 241, 243, 245, 248, 250, 252]))!
    expect(a.summary).toMatch(/^Baisse en fin de séance : les 3 dernières 14 s\/km plus lentes/)
  })
  it('pyramide : distances listées', () => {
    const laps = [lap(2000, 330), ...[200, 400, 600, 400, 200].flatMap((m) => [lap(m, 235), lap(200, 400)]), lap(2000, 340)]
    expect(analyzeIntervals(laps)!.label).toBe('200-400-600-400-200 m')
  })
})

describe('fractionné en tour automatique au km', () => {
  it('3 × 2000 m, récup 1 km : deux tours rapides qui se suivent font une fraction', () => {
    const laps = [km(330, 135), km(325, 138), km(322, 140), km(240, 165), km(242, 170), km(320, 150), km(241, 167), km(243, 171), km(322, 151), km(244, 168), km(246, 172), km(330, 150), km(335, 145), lap(600, 340, { hr: 140 })]
    const a = analyzeIntervals(laps)!
    expect(a.label).toBe('3 × 2 km')
    expect(a.recLabel).toBe('récup 1 km')
    expect(a.reps.map((r) => r.laps)).toEqual([[3, 4], [6, 7], [9, 10]])
    expect(a.warmup!.meters).toBe(3000)
    expect(a.cooldown!.meters).toBe(2600)
  })
  it('sortie régulière ou départ un peu rapide : pas de fractionné', () => {
    expect(analyzeIntervals([330, 328, 332, 335, 329, 331, 334].map((p) => km(p)))).toBeUndefined()
    expect(analyzeIntervals([312, 312, 312, 342, 345, 342, 345, 354, 354, 354].map((p) => km(p)))).toBeUndefined()
  })
  it('sortie vallonnée irrégulière : pas de fractionné', () => {
    expect(analyzeIntervals([330, 270, 335, 340, 268, 272, 338, 331].map((p) => km(p)))).toBeUndefined()
  })
  it('« fractions » où le cœur ne monte pas (descentes) : pas de fractionné', () => {
    expect(analyzeIntervals([km(330, 150), km(270, 140), km(335, 160), km(268, 141), km(336, 161), km(330, 150)])).toBeUndefined()
  })
})

describe('entraînement programmé dans Garmin', () => {
  it('les rôles écrits par la montre priment, même sans écart d\'allure net', () => {
    const laps = [lap(2000, 330, { role: 'echauffement' }), lap(1000, 300, { role: 'effort' }), lap(300, 320, { role: 'recup' }), lap(1000, 302, { role: 'effort' }), lap(300, 318, { role: 'recup' }), lap(1000, 301, { role: 'effort' }), lap(1500, 335, { role: 'retour' })]
    const a = analyzeIntervals(laps)!
    expect(a.source).toBe('montre')
    expect(a.label).toBe('3 × 1 km')
    expect(a.warmup!.meters).toBe(2000)
    expect(a.cooldown!.meters).toBe(1500)
  })
  it('fractions au temps (3 × 10 min au seuil, distance variable) : nommées par la durée', () => {
    const laps = [lap(2000, 320, { role: 'echauffement' }), lap(2210, 0, { role: 'effort', seconds: 600 }), lap(330, 0, { role: 'recup', seconds: 120 }), lap(2180, 0, { role: 'effort', seconds: 600 }), lap(320, 0, { role: 'recup', seconds: 120 }), lap(2240, 0, { role: 'effort', seconds: 600 }), lap(1500, 340, { role: 'retour' })]
    expect(analyzeIntervals(laps)!.label).toBe('3 × 10\'00')
  })
})

describe('comparaison au plan', () => {
  const plan = session([{ label: '10 × 400 m', meters: 400, reps: 10, paceSec: 240, recSec: 60 }])
  it('tout dans l\'allure, récups tenues : 100 %', () => {
    const a = analyzeIntervals(tenBy400(Array(10).fill(244)), plan)!
    expect(a.plan!.score).toBe(100)
    expect(a.plan!.details).toEqual(['10/10 fractions', 'toutes dans l\'allure'])
    expect(respectOfScore(a.plan!.score)).toBe('oui')
  })
  it('±3 % : 4:06 compte encore, 4:13 non', () => {
    const a = analyzeIntervals(tenBy400([246, 253, 240, 240, 240, 240, 240, 240, 240, 240]), plan)!
    expect(a.plan!.reps[0].inPace).toBe(true)
    expect(a.plan!.reps[1].inPace).toBe(false)
    expect(a.plan!.details[1]).toBe('9 dans l\'allure')
  })
  it('récups trop longues : comptent un peu', () => {
    const a = analyzeIntervals(tenBy400(Array(10).fill(240), 120), plan)!
    expect(a.plan!.details).toContain('récups un peu longues (2\'00 au lieu de 1\'00)')
    expect(a.plan!.score).toBe(85) // fractions parfaites (85 %), récups au double de la durée prévue (0 sur 15 %)
  })
  it('fractions manquantes', () => {
    const a = analyzeIntervals(tenBy400(Array(6).fill(240)), plan)!
    expect(a.plan!.details[0]).toBe('6/10 fractions')
    expect(respectOfScore(a.plan!.score)).toBe('partiel')
  })
  it('séance sans bloc répété : pas de comparaison', () => {
    expect(checkPlan({ reps: [], recoveries: [] }, session([{ label: 'EF', meters: 8000, paceSec: 330 }]))).toBeUndefined()
  })
})

// Cas tirés de vraies séances Garmin (entraînements programmés)
describe('séances réelles', () => {
  it('rôles de la montre faux après l\'arrêt de l\'entraînement : les fractions marquées « retour » sont reprises', () => {
    const laps = [lap(1000, 386, { role: 'echauffement' }), lap(1000, 371, { role: 'echauffement' }), lap(1000, 379, { role: 'echauffement' }), lap(512, 547, { role: 'echauffement' }),
      lap(1000, 229, { role: 'effort' }), lap(142, 423, { role: 'recup' }), lap(1000, 229, { role: 'effort' }), lap(129, 473, { role: 'retour' }),
      lap(1000, 230, { role: 'retour' }), lap(8, 0, { role: 'retour', seconds: 3 }), lap(129, 465, { role: 'retour' }), lap(1000, 236, { role: 'retour' }),
      lap(7, 0, { role: 'retour', seconds: 2 }), lap(94, 649, { role: 'retour' }), lap(1000, 232, { role: 'retour' }), lap(5, 0, { role: 'retour', seconds: 2 }), lap(128, 813, { role: 'retour' })]
    const a = analyzeIntervals(laps)!
    expect(a.label).toBe('5 × 1 km')
    expect(a.recoveries).toHaveLength(4)
  })
  it('récup active en alternance (1\'30 vite / 1\'30 moins vite), tours parasites à la fin', () => {
    const paces = [242, 268, 245, 269, 248, 272, 246, 280, 252, 280, 260, 280]
    const laps = [lap(11, 0, { seconds: 6, role: 'echauffement' }), ...paces.map((p) => lap(Math.round(90000 / p), p, { seconds: 90, role: 'effort' })),
      lap(9, 0, { seconds: 37, role: 'effort' }), ...Array.from({ length: 6 }, () => lap(1, 0, { seconds: 1, role: 'effort' })), lap(204, 1270, { role: 'retour' })]
    for (const ls of [laps, laps.map(({ role: _r, ...l }) => l)]) {
      const a = analyzeIntervals(ls)!
      expect(a.label).toBe('6 × 1\'30')
      expect(a.recLabel).toMatch(/^récup 1'30 active à 4:3\d$/)
    }
  })
  it('deux blocs au temps : « 4 × 4\'00 + 4 × 2\'00 », un tour parasite au départ ne compte pas', () => {
    const laps = [lap(5, 0, { seconds: 5 }), ...[900, 909, 900, 912].flatMap((m) => [lap(m, 0, { seconds: 240 }), lap(150, 0, { seconds: 60 })]),
      ...[510, 506, 529, 505].flatMap((m) => [lap(m, 0, { seconds: 120 }), lap(280, 0, { seconds: 120 })]), lap(1000, 354), lap(1000, 342)]
    const a = analyzeIntervals(laps)!
    expect(a.label).toBe('4 × 4\'00 + 4 × 2\'00')
    expect(a.recLabel).toBe('récup 1\'00 / 2\'00')
    expect(a.warmup).toBeUndefined()
    expect(a.reps[0].seconds).toBe(240)
  })
  it('motif répété : « 4 × (1 km + 500 m) »', () => {
    const laps = [lap(2000, 314), ...[249, 206, 239, 224, 233, 234, 222, 226].flatMap((p, i) => [lap(i % 2 ? 500 : 1000, p), lap(60, 0, { seconds: i % 2 ? 120 : 60 })]), lap(200, 600)]
    expect(analyzeIntervals(laps)!.label).toBe('4 × (1 km + 500 m)')
  })
})

describe('plan en blocs, séance en alternance', () => {
  it('4 × 1000 puis 4 × 500 prévus, faits en alternance 1000 / 500 : chaque fraction face à la bonne cible', () => {
    const plan = session([{ label: '4 × 1000 m', meters: 1000, reps: 4, paceSec: 235, recSec: 60 }, { label: '4 × 500 m', meters: 500, reps: 4, paceSec: 220, recSec: 120 }])
    const laps = [lap(2000, 314), ...[235, 220, 235, 220, 235, 220, 235, 220].flatMap((p, i) => [lap(i % 2 ? 500 : 1000, p), lap(60, 0, { seconds: i % 2 ? 120 : 60 })]), lap(1000, 330)]
    const a = analyzeIntervals(laps, plan)!
    expect(a.plan!.score).toBe(100)
    expect(a.plan!.byRep.map((c) => c!.planned.meters)).toEqual([1000, 500, 1000, 500, 1000, 500, 1000, 500])
    expect(a.plan!.recPlanned.slice(0, 3)).toEqual([60, 120, 60])
  })
})

describe('sortie sans entraînement programmé', () => {
  it('tous les tours marqués « effort » par la montre : MIND lit l\'allure (3 × 1,6 km, récup marchée 3\'00)', () => {
    const e = (meters: number, pace: number, seconds?: number) => lap(meters, pace, { role: 'effort', seconds })
    const laps = [e(1000, 305), e(1000, 294), e(525, 291), e(96, 0, 74), e(1000, 230), e(604, 240), e(208, 0, 180), e(1000, 232), e(617, 241), e(204, 0, 180),
      e(1000, 243), e(603, 250), e(401, 0, 360), e(1000, 360), e(1000, 345), e(837, 330)]
    const a = analyzeIntervals(laps)!
    expect(a.source).toBe('tours')
    expect(a.label).toBe('3 × 1,6 km')
    expect(a.recLabel).toBe('récup 3\'00')
  })
})

describe('écart des fractions à l\'allure cible', () => {
  const plan = session([{ label: '400 m', meters: 400, reps: 10, paceSec: 240, recSec: 60 }])
  it('10 × 400 m courus en 3:52 pour 4:00 visé : environ −3 %', () => {
    expect(paceGapOf(tenBy400(Array(10).fill(232)), plan)!).toBeCloseTo(-8 / 240, 2)
  })
  it('sans tours ou sans allure cible : rien', () => {
    expect(paceGapOf(undefined, plan)).toBeUndefined()
    expect(paceGapOf(tenBy400(), session([{ label: 'EF', meters: 8000 }]))).toBeUndefined()
  })
})
