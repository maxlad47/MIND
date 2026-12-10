// « Mes données » : l'utilisateur exporte tout ce qui le concerne, et supprime lui-même son compte (jamais un coach).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { P_MARATHON } from '@/engine/fixtures'

const MON = '2026-01-05'

async function fresh() {
  vi.resetModules()
  const mem = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) })
  vi.doMock('./supabase', () => ({ supabase: null, REMOTE: false }))
  return import('./store')
}

describe('mes données', () => {
  let s: Awaited<ReturnType<typeof fresh>>
  beforeEach(async () => { s = await fresh() })

  function setup() {
    s.signUp('tom@test.fr', 'secret1', 'Tom')
    const tom = s.currentUser()!
    s.submitQuestionnaire(tom.id, { ...P_MARATHON, firstName: 'Tom', startDate: MON }, MON)
    s.signUp('lea@test.fr', 'secret1', 'Léa')
    const lea = s.currentUser()!
    s.submitQuestionnaire(lea.id, { ...P_MARATHON, firstName: 'Léa', startDate: MON }, MON)
    s.mutate((d) => {
      d.profiles.push({ id: 'coach-1', role: 'coach', firstName: 'Max', email: 'coach@mind.app', reminderTime: '18:00', theme: 'auto', notifications: false, createdAt: '', onboarded: true })
      s.notify(d, 'coach-1', 'Douleur signalée', 'Léa a mal', `/coach/client/${lea.id}`)
      s.notify(d, lea.id, 'Analyse', 'ta semaine', '/app/today')
    })
    return { lea, tom }
  }

  it('exporte seulement les données de la personne, sans mot de passe', () => {
    const { lea } = setup()
    const out = s.exportMyData(s.getDB(), lea.id)
    expect((out.profile as { email: string }).email).toBe('lea@test.fr')
    expect((out.programs as { clientId: string }[]).length).toBeGreaterThan(0)
    expect((out.programs as { clientId: string }[]).every((p) => p.clientId === lea.id)).toBe(true)
    expect((out.questionnaires as { clientId: string }[]).every((q) => q.clientId === lea.id)).toBe(true)
    expect((out.notifications as { body: string }[]).map((n) => n.body)).toEqual(['ta semaine'])
    const json = JSON.stringify(out)
    expect(json).not.toContain('"pass"')
    expect(json).not.toContain('tom@test.fr')
  })

  it('un client supprime son compte : tout part, il est déconnecté, les autres ne bougent pas', () => {
    const { lea, tom } = setup()
    expect(s.deleteMyAccountLocal()).toBe(true)
    const d = s.getDB()
    expect(d.sessionUserId).toBeNull()
    expect(d.profiles.map((p) => p.id)).toEqual([tom.id, 'coach-1'])
    expect(d.programs.every((p) => p.clientId === tom.id)).toBe(true)
    expect(d.notifications).toHaveLength(0)
    expect(s.signIn('lea@test.fr', 'secret1').ok).toBe(false)
    expect(s.signIn('tom@test.fr', 'secret1').ok).toBe(true)
  })

  it('un coach ne peut pas supprimer son propre compte ici', () => {
    setup()
    s.mutate((d) => { d.sessionUserId = 'coach-1' })
    expect(s.deleteMyAccountLocal()).toBe(false)
    expect(s.getDB().profiles).toHaveLength(3)
  })
})
