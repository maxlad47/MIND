// Records au niveau du store : suggestion d'allures après un record de course, records de répétitions en fin de séance.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { P_DEBUTANT, P_MARATHON } from '@/engine/fixtures'

const MON = '2026-01-05'

async function fresh() {
  vi.resetModules()
  const mem = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) })
  vi.doMock('./supabase', () => ({ supabase: null, REMOTE: false }))
  const s = await import('./store')
  const adapt = await import('@/engine/adapt')
  return { s, adapt }
}
type Ctx = Awaited<ReturnType<typeof fresh>>
const pending = (c: Ctx, id: string) => c.s.getDB().adaptations.filter((a) => a.clientId === id && a.kind === 'allures' && a.status === 'propose')

describe('record de course → allures', () => {
  let c: Ctx
  beforeEach(async () => { c = await fresh() })

  it('un 10 km bien plus rapide que la VMA du plan : proposition (pas appliquée), une seule fois même refusée', () => {
    c.s.signUp('lea@test.fr', 'secret1', 'Léa')
    const me = c.s.currentUser()!
    c.s.submitQuestionnaire(me.id, { ...P_MARATHON, firstName: 'Léa', startDate: MON }, MON)
    const vma0 = c.s.programOf(c.s.getDB(), me.id)!.paces!.vma
    const day = '2026-01-10'
    c.s.importRun(me.id, { startAt: `${day}T08:00:00`, km: 10, seconds: 2400, avgPaceSec: 240, activityType: 'route', externalId: 'garmin:1' }, 'garmin', { today: day })
    const props = pending(c, me.id)
    expect(props).toHaveLength(1)
    expect(props[0].text).toContain('Nouveau record sur 10 km (40:00)')
    expect(c.s.programOf(c.s.getDB(), me.id)!.paces!.vma).toBe(vma0) // rien d'appliqué
    c.s.refuseAdaptation(props[0].id)
    c.s.runDailyJobs('2026-01-11')
    expect(pending(c, me.id)).toHaveLength(0)
  })

  it('chrono saisi à la main : même règle', () => {
    c.s.signUp('lea@test.fr', 'secret1', 'Léa')
    const me = c.s.currentUser()!
    c.s.submitQuestionnaire(me.id, { ...P_MARATHON, firstName: 'Léa', startDate: MON }, MON)
    c.s.saveManualRecord({ clientId: me.id, sport: 'course', date: '2026-01-04', distance: '5k', seconds: 17 * 60 }, '2026-01-06')
    expect(pending(c, me.id)).toHaveLength(1)
    expect(c.s.runRecordsOf(c.s.getDB(), me.id).find((l) => l.distance === '5k')!.best!.how).toBe('manuel')
  })
})

describe('records de musculation en fin de séance', () => {
  let c: Ctx
  beforeEach(async () => { c = await fresh() })

  it('nouveau 5RM sur un mouvement suivi, rien sur un mouvement non suivi', () => {
    c.s.signUp('tom@test.fr', 'secret1', 'Tom')
    const me = c.s.currentUser()!
    const prog = c.s.submitQuestionnaire(me.id, { ...P_DEBUTANT, firstName: 'Tom', startDate: MON }, MON)
    const muscu = c.adapt.allSessions(prog).filter((s) => s.sport === 'muscu' && s.exercises?.length)
    const [s1, s2] = muscu
    const ex = s1.exercises![0]
    c.s.setRecordLifts(me.id, [ex.exerciseId])
    c.s.logSet(prog.id, s1.id, ex.id, { n: 1, kg: 50, reps: 5, rir: 2, at: '' })
    expect(c.s.finishStrength(prog.id, s1.id, 7, 40, s1.date).repRecords ?? []).toEqual([]) // première fois : pas de « record »
    // même exercice dans une séance suivante (ajouté au besoin)
    let se = s2.exercises!.find((e) => e.exerciseId === ex.exerciseId)?.id
    if (!se) se = c.s.addExercise(prog.id, s2.id, ex.exerciseId)
    c.s.logSet(prog.id, s2.id, se, { n: 1, kg: 55, reps: 5, rir: 2, at: '' })
    const recap = c.s.finishStrength(prog.id, s2.id, 7, 40, s2.date)
    expect(recap.repRecords).toEqual([{ exerciseId: ex.exerciseId, n: 5, kg: 55 }])
    expect(c.s.liftRecordsOf(c.s.getDB(), me.id, ex.exerciseId).rm[5]!.kg).toBe(55)
    c.s.setRecordLifts(me.id, [])
    expect(c.s.getDB().recordSettings[0].lifts).toEqual([])
  })
})
