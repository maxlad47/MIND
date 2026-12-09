// Diète : dépense, objectif, calories variables, macros, ajustement hebdomadaire, recettes, recherche.
import { describe, expect, it } from 'vitest'
import {
  bmr, cookState, cookTwin, defaultSettings, fromOff, kcalFor, macrosFor, plan, recipeFood, searchFoods, sessionKcal, spendBonus, spendMode, stepsKcal, totalOf, validEan, weeklySuggestion,
  type Body, type NutritionSettings,
} from './nutrition'
import { addDays } from './utils'

const me: Body = { sex: 'homme', age: 30, heightCm: 180, weightKg: 77 }
const S = (p: Partial<NutritionSettings> = {}): NutritionSettings => ({ ...defaultSettings('u1', '2026-11-01'), ...p })

describe('dépense au repos', () => {
  it('Mifflin-St Jeor, Harris révisée, Henry ; masse maigre sans % de gras → Mifflin', () => {
    expect(Math.round(bmr('mifflin', me))).toBe(1750) // 770 + 1125 − 150 + 5
    expect(Math.round(bmr('harris', me))).toBe(Math.round(88.362 + 13.397 * 77 + 4.799 * 180 - 5.677 * 30))
    expect(Math.round(bmr('henry', me))).toBe(Math.round(14.2 * 77 + 593))
    expect(bmr('cunningham', me)).toBe(bmr('mifflin', me))
    expect(Math.round(bmr('cunningham', { ...me, bodyFatPct: 15 }))).toBe(Math.round(500 + 22 * 77 * 0.85))
    expect(Math.round(bmr('mifflin', { ...me, sex: 'femme' }))).toBe(1584)
  })
  it('séances et pas', () => {
    expect(sessionKcal({ sport: 'course', km: 10 }, 77)).toBe(732)
    expect(sessionKcal({ sport: 'muscu', minutes: 60 }, 77)).toBe(308)
    expect(stepsKcal(10000, 77)).toBe(185)
    expect(stepsKcal(3000, 77)).toBe(0)
  })
})

describe('objectif selon l\'activité réelle', () => {
  it('toi (6 séances, 10 000 pas) mange plus qu\'un client en sèche à 2 séances et 5 000 pas', () => {
    const toi = plan(S({ goal: 'seche' }), me, { stepsAvg: 10000, trainingWeekKcal: 3000, trainingDays: 6 })
    const lui = plan(S({ goal: 'seche' }), me, { stepsAvg: 5000, trainingWeekKcal: 700, trainingDays: 2 })
    expect(toi.tdee - lui.tdee).toBeGreaterThan(400)
    expect(toi.base).toBeGreaterThan(lui.base)
    expect(toi.parts.some((p) => /^Pas \(10\s000 \/ jour\)$/.test(p.label))).toBe(true)
  })
  it('sèche : déficit ≈ 0,5 %/sem ; prise : surplus ≈ 0,25 %/sem ; jamais sous le métabolisme de base', () => {
    const a = { stepsAvg: 8000, trainingWeekKcal: 2000, trainingDays: 4 }
    const m = plan(S(), me, a), s = plan(S({ goal: 'seche' }), me, a), p = plan(S({ goal: 'prise' }), me, a)
    expect(m.base - s.base).toBeGreaterThan(350)
    expect(m.base - s.base).toBeLessThan(500)
    expect(p.base - m.base).toBeGreaterThan(150)
    expect(p.base - m.base).toBeLessThan(260)
    const extreme = plan(S({ goal: 'seche', rate: 3 }), { ...me, weightKg: 50 }, { trainingWeekKcal: 0, trainingDays: 0 })
    expect(extreme.base).toBeGreaterThanOrEqual(extreme.bmr)
  })
  it('calculateur classique : métabolisme × NAP', () => {
    const p = plan(S({ method: 'calculateur', nap: 1.55 }), me, { trainingWeekKcal: 0, trainingDays: 0 })
    expect(p.tdee).toBe(Math.round((1750 * 1.55) / 10) * 10)
  })
  it('les ajustements acceptés s\'ajoutent', () => {
    const a = { trainingWeekKcal: 1000, trainingDays: 3 }
    expect(plan(S({ offset: 150 }), me, a).base - plan(S(), me, a).base).toBe(150)
  })
  it('reverse diet : part de l\'apport de sèche, jamais au-dessus du maintien', () => {
    const a = { trainingWeekKcal: 1500, trainingDays: 4 }
    const r = plan(S({ goal: 'reverse', reverseStartKcal: 1900 }), me, a)
    expect(r.base).toBe(1900)
    expect(plan(S({ goal: 'reverse', reverseStartKcal: 1900, offset: 5000 }), me, a).base).toBe(r.tdee)
  })
})

describe('calories variables et choix du client', () => {
  const a = { trainingWeekKcal: 1800, trainingDays: 4 }
  it('même total sur la semaine, plus les jours d\'entraînement', () => {
    const p = plan(S({ cycling: true }), me, a)
    expect(p.train! - p.rest!).toBeGreaterThanOrEqual(200)
    expect(Math.abs((p.train! * 4 + p.rest! * 3) / 7 - p.proposed)).toBeLessThan(15)
    expect(kcalFor(p, true)).toBe(p.train)
    expect(kcalFor(p, false)).toBe(p.rest)
  })
  it('le client écrase : 3 500 / 2 000, ou une seule valeur', () => {
    const p = plan(S({ cycling: true, custom: { trainKcal: 3500, restKcal: 2000 } }), me, a)
    expect([p.train, p.rest, p.customKcal]).toEqual([3500, 2000, true])
    const q = plan(S({ custom: { kcal: 2002 } }), me, a)
    expect([q.base, kcalFor(q, true), q.customKcal]).toEqual([2002, 2002, true])
  })
  it('macros proposées, ou celles du client ; glucides = le reste', () => {
    const m = macrosFor(S({ goal: 'seche' }), 77, 2200)
    expect(m.p).toBe(169)
    expect(m.f).toBe(69)
    expect(m.c).toBe(Math.round((2200 - 169 * 4 - 69 * 9) / 4))
    expect(m.fib).toBe(31)
    const c = macrosFor(S({ custom: { proteinG: 140, fatG: 90 } }), 77, 2500)
    expect([c.p, c.f, c.c]).toEqual([140, 90, Math.round((2500 - 560 - 810) / 4)])
  })
})

describe('ajustement de la semaine', () => {
  const today = '2026-11-30'
  const series = (start: number, perDay: number) => Array.from({ length: 14 }, (_, i) => ({ date: addDays(today, i - 13), kg: start + perDay * i }))
  it('prise de masse qui stagne : +150 ; sèche qui stagne : −150 ; maintien stable : rien', () => {
    expect(weeklySuggestion(S({ goal: 'prise' }), series(77, 0), today, 2800, 3000)?.delta).toBe(150)
    expect(weeklySuggestion(S({ goal: 'seche' }), series(77, 0), today, 2800, 2400)?.delta).toBe(-150)
    expect(weeklySuggestion(S({ goal: 'maintien' }), series(77, 0.001), today, 2800, 2800)).toBeUndefined()
  })
  it('sèche trop rapide : +100 ; prise trop rapide : −100', () => {
    expect(weeklySuggestion(S({ goal: 'seche' }), series(80, -0.15), today, 2800, 2200)?.delta).toBe(100)
    expect(weeklySuggestion(S({ goal: 'prise' }), series(77, 0.06), today, 2800, 3000)?.delta).toBe(-100)
  })
  it('reverse : +75 tant que le poids est stable, puis propose le maintien', () => {
    expect(weeklySuggestion(S({ goal: 'reverse' }), series(75, 0), today, 2800, 2200)?.delta).toBe(75)
    expect(weeklySuggestion(S({ goal: 'reverse' }), series(75, 0), today, 2800, 2800)).toMatchObject({ switchTo: 'maintien', delta: 0 })
    expect(weeklySuggestion(S({ goal: 'reverse' }), series(75, 0.08), today, 2800, 2200)).toBeUndefined()
  })
  it('rien sans assez de pesées, trop tôt, ou déjà décidé cette semaine', () => {
    expect(weeklySuggestion(S({ goal: 'prise' }), series(77, 0).slice(0, 5), today, 2800, 3000)).toBeUndefined()
    expect(weeklySuggestion(S({ goal: 'prise', startedAt: '2026-11-25' }), series(77, 0), today, 2800, 3000)).toBeUndefined()
    expect(weeklySuggestion(S({ goal: 'prise', decisions: [{ week: '2026-11-30', delta: 150, accepted: false, at: '' }] }), series(77, 0), today, 2800, 3000)).toBeUndefined()
  })
})

describe('recettes, journal, recherche, produits', () => {
  it('blanquette : valeurs pour 100 g et portion, avec poids cuit', () => {
    const r = recipeFood({ id: 'r', clientId: 'u1', name: 'Blanquette', portions: 4, cookedG: 1600, at: '', ingredients: [
      { key: 'c:1', name: 'Veau', grams: 800, per100: { kcal: 150, p: 20, c: 0, f: 8, fib: 0 } },
      { key: 'c:2', name: 'Crème', grams: 200, per100: { kcal: 300, p: 2, c: 3, f: 30, fib: 0 } },
    ] })
    expect(r.totalG).toBe(1600)
    expect(r.portionG).toBe(400)
    expect(r.per100.kcal).toBe(Math.round((1200 + 600) / 16))
  })
  it('totaux du journal', () => {
    const t = totalOf([{ id: 'a', meal: 'dejeuner', key: 'c:1', name: 'Riz', grams: 200, per100: { kcal: 146, p: 3, c: 31.7, f: 0.6, fib: 1.1 } }])
    expect(Math.round(t.kcal)).toBe(292)
    expect(t.c).toBeCloseTo(63.4)
  })
  it('un plat entier compte ses totaux tels quels', () => {
    const plat = { kcal: 850, p: 45, c: 80, f: 35, fib: 0 }
    const t = totalOf([
      { id: 'a', meal: 'dejeuner', key: 'plat:1', name: 'Burger frites', grams: 100, per100: plat, dish: true },
      { id: 'b', meal: 'dejeuner', key: 'c:1', name: 'Riz', grams: 200, per100: { kcal: 146, p: 3, c: 31.7, f: 0.6, fib: 1.1 } },
    ])
    expect(Math.round(t.kcal)).toBe(850 + 292)
    expect(t.p).toBeCloseTo(45 + 6)
  })
  it('recherche sans accents, mots dans le désordre, « commence par » d\'abord', () => {
    const list = [{ name: 'Poulet, filet, sans peau, cru' }, { name: 'Pâtes alimentaires, cuites' }, { name: 'Filet de poulet rôti' }, { name: 'Œuf, cru' }]
    expect(searchFoods(list, 'filet poulet').map((x) => x.name)).toEqual(['Filet de poulet rôti', 'Poulet, filet, sans peau, cru'])
    expect(searchFoods(list, 'pates')).toHaveLength(1)
    expect(searchFoods(list, 'oeuf')).toHaveLength(1)
  })
  it('produit Open Food Facts', () => {
    const f = fromOff('3017620422003', { product_name: 'Nutella', brands: 'Ferrero,Nutella', serving_quantity: '15', nutriments: { 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9, fiber_100g: 0 } })
    expect(f).toEqual({ key: 'off:3017620422003', name: 'Nutella · Ferrero', per100: { kcal: 539, p: 6.3, c: 57.5, f: 30.9, fib: 0 }, portionG: 15 })
    expect(fromOff('1', { product_name: 'x', nutriments: {} })).toBeUndefined()
  })
})

describe('cru / cuit et code-barres', () => {
  const L = ['Pâtes sèches standard, crues', 'Pâtes sèches standard, cuites, non salées', 'Pâtes fraîches, aux oeufs, crues', 'Quinoa, cru', "Quinoa, bouilli/cuit à l'eau, non salé", 'Poulet, filet, sans peau, cru', 'Poulet, filet, sans peau, sauté/poêlé', 'Yaourt nature']
    .map((name, i) => ({ key: `c:${i}`, name }))
  it("lit l'état dans le nom Ciqual", () => {
    expect(cookState('Pâtes sèches standard, crues')).toBe('cru')
    expect(cookState('Riz blanc, cuit, non salé')).toBe('cuit')
    expect(cookState("Lentille verte, bouillie/cuite à l'eau")).toBe('cuit')
    expect(cookState("Boeuf, bavette d'aloyau, grillée/poêlée")).toBe('cuit')
    expect(cookState('Polenta ou semoule de maïs, précuite, sèche')).toBe('cru')
    expect(cookState('Yaourt nature')).toBeUndefined()
  })
  it("retrouve le même aliment dans l'autre état", () => {
    expect(cookTwin(L[0], L)?.name).toBe('Pâtes sèches standard, cuites, non salées')
    expect(cookTwin(L[1], L)?.name).toBe('Pâtes sèches standard, crues')
    expect(cookTwin(L[3], L)?.name).toBe("Quinoa, bouilli/cuit à l'eau, non salé")
    expect(cookTwin(L[5], L)?.name).toBe('Poulet, filet, sans peau, sauté/poêlé')
    expect(cookTwin(L[2], L)).toBeUndefined()
    expect(cookTwin(L[7], L)).toBeUndefined()
  })
  it('somme de contrôle EAN', () => {
    expect(validEan('3017620422003')).toBe(true) // pâte à tartiner
    expect(validEan('3017620422004')).toBe(false)
    expect(validEan('96385074')).toBe(true)
    expect(validEan('12345')).toBe(false)
  })
})

describe('selon ma dépense (maintien)', () => {
  const D = '2026-12-11' // vendredi
  // 14 jours d'avant : dépense active habituelle 1 000 kcal, un jour à 2 000
  const past = Array.from({ length: 14 }, (_, i) => ({ date: addDays(D, -(i + 1)), kcalActive: i === 3 ? 2000 : 1000 }))
  const usual = (13 * 1000 + 2000) / 14

  it('maintien seulement', () => {
    expect(spendMode(S({ goal: 'maintien', adaptive: true }))).toBe(true)
    expect(spendMode(S({ goal: 'seche', adaptive: true }))).toBe(false)
    expect(spendMode(S({ goal: 'maintien' }))).toBe(false)
  })
  it('journée calme ou matin : pas de bonus, base un peu baissée pour équilibrer la semaine', () => {
    const b = spendBonus([...past, { date: D, kcalActive: 150 }], D, 77)!
    expect(b).toMatchObject({ bonus: 0, source: 'montre', today: 150, usual: Math.round(usual) })
    expect(b.reduction).toBe(Math.round(((2000 - usual) * 0.5) / 14 / 10) * 10)
    expect(spendBonus(past, D, 77)!.bonus).toBe(0) // pas encore de données aujourd'hui
  })
  it('padel + 20 000 pas : moitié de l\'écart, plafonnée à 400', () => {
    expect(spendBonus([...past, { date: D, kcalActive: 1500 }], D, 77)!.bonus).toBe(Math.round(((1500 - usual) * 0.5) / 10) * 10)
    expect(spendBonus([...past, { date: D, kcalActive: 3000 }], D, 77)!.bonus).toBe(400)
  })
  it('sans kcal de la montre : estimation avec les pas et les sports', () => {
    const p2 = past.map((d) => ({ date: d.date, steps: 8000 }))
    const b = spendBonus([...p2, { date: D, steps: 20000, sportKcal: 600 }], D, 77)!
    expect(b.source).toBe('pas')
    expect(b.bonus).toBe(400) // (stepsKcal(20000) + 600 − stepsKcal(8000)) / 2 = (493 + 600 − 123) / 2 ≈ 485 → plafond
  })
  it('moins de 5 jours de données : pas de mode (objectif fixe)', () => {
    expect(spendBonus(past.slice(0, 4), D, 77)).toBeUndefined()
  })
  it('la semaine reste au maintien : moyenne des objectifs ≈ base', () => {
    const days = Array.from({ length: 28 }, (_, i) => ({ date: addDays(D, -27 + i), kcalActive: [900, 1000, 1800, 950, 1100, 2400, 1000][i % 7] }))
    const last7 = days.slice(-7).map((d) => { const b = spendBonus(days, d.date, 77)!; return b.bonus - b.reduction })
    expect(Math.abs(last7.reduce((a, b) => a + b, 0) / 7)).toBeLessThanOrEqual(15)
  })
  it('le mode coupe les calories entraînement / repos', () => {
    const p = plan(S({ goal: 'maintien', adaptive: true, cycling: true }), me, { trainingWeekKcal: 2000, trainingDays: 4 })
    expect(p.train).toBeUndefined()
    expect(kcalFor(p, true)).toBe(p.base)
  })
})
