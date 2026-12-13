// Séance de course en étapes : reprise de l'ancien format, opérations sur l'arbre, estimation, version à plat.
import { describe, expect, it } from 'vitest'
import { plannedReps } from './intervals'
import { runPlanFromTemplate } from './libre'
import { computePaces, describeBlock, roundRunPlan } from './running'
import {
  canMove, canWrap, duplicateNode, estimateSteps, findNode, fmtStepDistance, fmtStepTime, isRepeat, moveNode, newRepeat, newStep, planFromSteps, removeNode, stepsOf, stepsSummary,
  stepTime, stepTitle, targetText, unroll, unwrapNode, wrapNode,
} from './runsteps'
import type { RunNode, RunRepeat, RunStep, Session } from './types'

const paces = computePaces(15, 'vma')
const t = (sec: number) => ({ type: 'temps' as const, seconds: sec })
const m = (x: number) => ({ type: 'distance' as const, meters: x })
const allure = (from: number, to: number) => ({ type: 'allure' as const, from, to })

/** 15 min d'échauffement, 3 × (1600 – 3 min – 1200 – 3 min – 800 – 2 min – 400 – 5 min), 15 min de retour au calme. */
function pyramide(): RunNode[] {
  return [
    newStep('echauffement', t(900)),
    newRepeat(3, [
      newStep('course', m(1600), allure(250, 260)), newStep('recup', t(180)),
      newStep('course', m(1200), allure(245, 255)), newStep('recup', t(180)),
      newStep('course', m(800), allure(240, 250)), newStep('recup', t(120)),
      newStep('course', m(400), allure(230, 240)), newStep('recup', t(300)),
    ]),
    newStep('retour', t(900)),
  ]
}

describe('séance en étapes', () => {
  it('ancien format : échauffement, blocs répétés avec récup, retour au calme ; allure de référence → fourchette de ±5 s/km', () => {
    const steps = stepsOf({ kind: 'vma', warmupMin: 15, cooldownMin: 10, blocks: [{ id: 'b', reps: 10, meters: 400, pace: 'vma', recSec: 60, recLabel: 'trot' }] }, paces)
    expect(steps).toHaveLength(3)
    expect(steps[0]).toMatchObject({ kind: 'echauffement', duration: t(900) })
    const r = steps[1] as RunRepeat
    expect(r).toMatchObject({ kind: 'repetition', times: 10 })
    expect(r.steps[0]).toMatchObject({ kind: 'course', duration: m(400), target: { type: 'allure', from: Math.round(paces.vmaPace) - 5, to: Math.round(paces.vmaPace) + 5 } })
    expect(r.steps[1]).toMatchObject({ kind: 'recup', duration: t(60), note: 'trot' })
    expect(steps[2]).toMatchObject({ kind: 'retour', duration: t(600) })
    // un modèle déjà en étapes est rendu tel quel
    const own = pyramide()
    expect(stepsOf({ kind: 'vma', steps: own }, paces)).toBe(own)
  })

  it('pyramide × 3 : chaque course devient une fraction avec la récup qui la suit ; résumé et estimation', () => {
    const steps = pyramide()
    expect(unroll(steps)).toHaveLength(2 + 3 * 8)
    const plan = planFromSteps(steps, paces)
    expect(plan.warmup).toBe('15 min d\'échauffement.')
    expect(plan.cooldown).toBe('15 min de retour au calme.')
    expect(plan.blocks).toHaveLength(12)
    expect(plan.blocks.map((b) => b.meters).slice(0, 4)).toEqual([1600, 1200, 800, 400])
    expect(plan.blocks.map((b) => b.recSec).slice(0, 4)).toEqual([180, 180, 120, 300])
    expect(plan.blocks.every((b) => b.interval && b.paceSec)).toBe(true)
    expect(plan.blocks[0].paceSec).toBe(255)
    // fractions prévues pour la comparaison aux tours de la montre
    const s = { run: { ...plan, steps } } as unknown as Session
    expect(plannedReps(s)).toHaveLength(12)
    expect(stepsSummary(steps)).toBe('3 × (1600 m + 1200 m + 800 m + 400 m)')
    const est = estimateSteps(steps, paces)
    expect(est.steps).toBe(26)
    expect(est.km).toBeGreaterThan(12) // 12 km de fractions, plus échauffement, récups et retour au calme
    expect(est.minutes).toBeGreaterThan(30 + 39 + 30)
  })

  it('« N × (course + récup) » reste un bloc répété ; une course seule, un bloc d\'un seul tenant', () => {
    const plan = planFromSteps([newRepeat(10, [newStep('course', m(400)), newStep('recup', t(60), { type: 'aucune' }, 'marche')]), newStep('course', m(5000))], paces)
    expect(plan.blocks[0]).toMatchObject({ reps: 10, meters: 400, recSec: 60, recLabel: 'marche' })
    expect(plan.blocks[0].interval).toBeUndefined()
    expect(plan.blocks[1]).toMatchObject({ meters: 5000 })
    expect(plan.blocks[1].reps).toBeUndefined()
  })

  it('séance prévue : les étapes sont gardées, les distances du client ne sont pas arrondies', () => {
    const run = runPlanFromTemplate({ kind: 'vma', steps: pyramide() }, paces)
    expect(run.steps).toHaveLength(3)
    roundRunPlan(run)
    expect(Number.isInteger(run.totalKm)).toBe(true)
    expect(run.blocks[0].meters).toBe(1600)
  })

  it('monter / descendre : une étape entre dans la répétition voisine, la première en sort', () => {
    const wu = newStep('echauffement', t(600))
    const rep = newRepeat(3, [newStep('course', m(400)), newStep('recup', t(60))])
    const nodes: RunNode[] = [wu, rep]
    // l'échauffement descend : il entre en tête de la répétition
    const a = moveNode(nodes, wu.id, 1)
    expect(a).toHaveLength(1)
    expect((a[0] as RunRepeat).steps[0].id).toBe(wu.id)
    // il remonte : il ressort avant la répétition
    const b = moveNode(a, wu.id, -1)
    expect(b.map((n) => n.id)).toEqual([wu.id, rep.id])
    expect(canMove(b, wu.id, -1)).toBe(false)
    // deux étapes voisines s'échangent
    const [run, rec] = rep.steps
    const c = moveNode(b, rec.id, -1)
    expect((c[1] as RunRepeat).steps.map((n) => n.id)).toEqual([rec.id, run.id])
  })

  it('répéter, retirer la répétition, dupliquer, supprimer ; 2 niveaux de répétition au plus', () => {
    const s = newStep('course', m(400))
    const one = wrapNode([s], s.id)
    expect(one[0]).toMatchObject({ kind: 'repetition', times: 2 })
    const two = wrapNode(one, one[0].id) // 2 niveaux : possible
    expect(isRepeat(two[0]) && isRepeat(two[0].steps[0])).toBe(true)
    expect(canWrap(two, two[0].id)).toBe(false) // un 3e niveau : refusé
    expect(canWrap(two, s.id)).toBe(false)
    expect(unwrapNode(one, one[0].id)[0].id).toBe(s.id)
    const d = duplicateNode(one, s.id)
    expect((d.nodes[0] as RunRepeat).steps.map((n) => n.id)).toEqual([s.id, d.id])
    expect(findNode(d.nodes, d.id!)).toMatchObject({ kind: 'course', duration: m(400) })
    // une répétition vidée disparaît
    expect(removeNode(one, s.id)).toEqual([])
  })

  it('fraction de piste : le temps à faire d\'abord (fourchette), l\'allure ensuite ; rien au-delà de 2000 m', () => {
    const rep = newStep('course', m(400), allure(253, 263))
    expect(stepTime(rep)).toBe('1\'41–1\'45')
    expect(stepTitle(rep)).toBe('Course · 400 m en 1\'41–1\'45')
    expect(stepsSummary([newRepeat(6, [rep, newStep('recup', t(60))])])).toBe('6 × 400 m en 1\'41–1\'45')
    expect(planFromSteps([newRepeat(6, [rep, newStep('recup', t(60))])], paces).blocks[0].label).toBe('6 × 400 m en 1\'41–1\'45 (4:13–4:23/km)')
    expect(stepTime(newStep('course', m(800), allure(255, 265)))).toBe('3\'24–3\'32')
    expect(stepTime(newStep('course', m(200), allure(200, 210)))).toBe('40–42 s')
    expect(stepTime(newStep('course', m(2000), allure(240, 240)))).toBe('8\'00')
    expect(stepTime(newStep('course', m(3000), allure(240, 250)))).toBeUndefined() // au-delà de 2000 m : l'allure seule
    expect(stepTime(newStep('course', t(60), allure(240, 250)))).toBeUndefined() // fraction au temps
    expect(stepTime(newStep('course', m(400), { type: 'zone', zone: 5 }))).toBeUndefined() // pas d'allure, pas de temps
    expect(stepTitle(newStep('course', m(8000), allure(330, 340)))).toBe('Course · 8 km')
    // pyramide : le résumé reste court, le temps est dans chaque étape
    expect(stepsSummary(pyramide())).toBe('3 × (1600 m + 1200 m + 800 m + 400 m)')
  })

  it('séance du programme : « 6 × 400 m en 1\'41–1\'45 (4:13–4:23/km) », footing et fractions au temps inchangés', () => {
    expect(describeBlock({ label: '6 × 400 m', meters: 400, reps: 6, paceSec: 258, recSec: 75, recLabel: 'trot' })).toBe('6 × 400 m en 1\'41–1\'45 (4:13–4:23/km), récup 75 s trot')
    expect(describeBlock({ label: 'Footing', meters: 8000, paceSec: 335 })).toBe('8 km à 5:35/km')
    expect(describeBlock({ label: '3 × 8 min', seconds: 480, reps: 3, paceSec: 250, recSec: 120, recLabel: 'trot' })).toBe('3 × 8 min à 4:10/km, récup 2 min trot')
  })

  it('textes de l\'objectif', () => {
    expect(targetText(allure(310, 300))).toBe('Allure 5:00–5:10 /km')
    expect(targetText(allure(300, 300))).toBe('Allure 5:00 /km')
    expect(targetText({ type: 'zone', zone: 4 }, 187)).toBe('Zone FC 4 · 163–174 bpm')
    expect(targetText({ type: 'fc', from: 150, to: 165 })).toBe('FC 150–165 bpm')
    expect(targetText({ type: 'cadence', from: 170, to: 180 })).toBe('Cadence 170–180 pas/min')
    const lap: RunStep = newStep('retour', { type: 'lap' })
    expect(estimateSteps([lap], paces)).toMatchObject({ km: 0, laps: 1 })
  })
})

describe('textes des étapes', () => {
  it("durées : secondes, minutes, heures, sans « 1 h 60 » à l'arrondi", () => {
    expect(fmtStepTime(45)).toBe('45 s')
    expect(fmtStepTime(180)).toBe('3 min')
    expect(fmtStepTime(90)).toBe('1 min 30')
    expect(fmtStepTime(3900)).toBe('1 h 05')
    expect(fmtStepTime(7170)).toBe('2 h 00') // 1 h 59 min 30 s
    expect(fmtStepTime(3629)).toBe('1 h 00')
  })
  it('distances : mètres sous 3 km, puis km à la virgule', () => {
    expect(fmtStepDistance(400)).toBe('400 m')
    expect(fmtStepDistance(2999.6)).toBe('3000 m')
    expect(fmtStepDistance(12500)).toBe('12,5 km')
  })
})
