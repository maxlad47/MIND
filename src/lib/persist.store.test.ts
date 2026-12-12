// Relecture des données enregistrées sur l'appareil : ancienne version, copie abîmée ou illisible.
import { describe, expect, it, vi } from 'vitest'

async function storeWith(saved: string | null) {
  vi.resetModules()
  const mem = new Map<string, string>()
  if (saved !== null) mem.set('mind.db.v2', saved)
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) })
  vi.doMock('./supabase', () => ({ supabase: null, REMOTE: false }))
  return { s: await import('./store'), mem }
}

describe('relecture des données locales', () => {
  it('une collection au mauvais format est remplacée, le reste est gardé', async () => {
    const { s } = await storeWith(JSON.stringify({ v: 1, programs: null, weights: [{ id: 'w1', clientId: 'u1', date: '2026-12-01', kg: 70 }, null], drafts: [], sessionUserId: 42, inconnu: 'gardé' }))
    const db = s.getDB()
    expect(db.programs).toEqual([])
    expect(db.weights).toHaveLength(1) // l'élément vide est écarté, la pesée reste
    expect(db.drafts).toEqual({})
    expect(db.sessionUserId).toBeNull()
    expect(db.consents).toEqual([]) // collection apparue depuis : créée vide
    expect((db as unknown as Record<string, unknown>).inconnu).toBe('gardé')
  })

  it('une copie illisible est mise de côté au lieu d\'être écrasée sans trace', async () => {
    const { s, mem } = await storeWith('{"v":1,"programs":[{"id":"p1"')
    expect(s.getDB().programs).toEqual([])
    expect(mem.get('mind.db.v2.illisible')).toBe('{"v":1,"programs":[{"id":"p1"')
  })

  it('sanitizeDB : ni objet ni tableau → données vides', async () => {
    const { s } = await storeWith(null)
    expect(s.sanitizeDB(null).programs).toEqual([])
    expect(s.sanitizeDB([1, 2]).profiles).toEqual([])
    expect(s.sanitizeDB('texte').lastJobs).toEqual({})
  })
})
