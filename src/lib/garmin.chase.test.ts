// Relance automatique de la synchro Garmin après une sortie : quand faut-il chercher la sortie toutes les minutes ?
import { describe, expect, it, vi } from 'vitest'

async function setup() {
  vi.resetModules()
  const mem = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) })
  vi.doMock('./supabase', () => ({ supabase: null, REMOTE: false }))
  const seed = await import('./seed')
  const garmin = await import('./garmin')
  const adapt = await import('@/engine/adapt')
  return { db: seed.buildSeed(), garmin, adapt }
}

describe('relance automatique après une sortie', () => {
  it('séance de course prévue aujourd\'hui et pas remplie : oui ; une fois faite : non', async () => {
    const { db, garmin, adapt } = await setup()
    const lea = db.profiles.find((p) => p.email === 'lea@demo.mind')!
    const prog = db.programs.find((p) => p.clientId === lea.id && p.status === 'actif')!
    const run = adapt.allSessions(prog).find((s) => s.sport === 'course' && s.status === 'prevue')!
    expect(garmin.shouldChase(db, lea.id, run.date)).toBe(true)
    run.status = 'faite'
    const others = adapt.allSessions(prog).filter((s) => s.date === run.date && s.sport === 'course' && s.status === 'prevue')
    expect(garmin.shouldChase(db, lea.id, run.date)).toBe(others.length > 0)
  })

  it('pas de course aujourd\'hui : non, sauf si Garmin a signalé une sortie en préparation', async () => {
    const { db, garmin } = await setup()
    const lea = db.profiles.find((p) => p.email === 'lea@demo.mind')!
    expect(garmin.shouldChase(db, lea.id, '1999-01-01')).toBe(false)
    db.garminLinks = [...db.garminLinks.filter((l) => l.clientId !== lea.id), { id: lea.id, clientId: lea.id, allowed: true, state: 'liee', waiting: 1 }]
    expect(garmin.shouldChase(db, lea.id, '1999-01-01')).toBe(true)
  })
})

describe('région des fonctions serveur', () => {
  it('tout en Irlande, sauf la clé personnelle Garmin (temporaire, Garmin bloque l\'Europe)', async () => {
    const { garmin } = await setup()
    expect(garmin.regionOf('garmin-personal-sync')).toBe('?forceFunctionRegion=us-east-1')
    expect(garmin.regionOf('garmin-personal-link')).toBe('?forceFunctionRegion=us-east-1')
    for (const fn of ['garmin-connect', 'garmin-link', 'google-health-sync', 'google-health-link', 'poids']) expect(garmin.regionOf(fn)).toBe('?forceFunctionRegion=eu-west-1')
  })
})
