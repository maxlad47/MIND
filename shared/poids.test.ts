// Poids : lecture des pesées envoyées par le raccourci iPhone, clé de raccourci, calculs de tendance.
import { describe, expect, it } from 'vitest'
import { localDay, parseWeight, readNumber } from './poids'
import { handlePush, handleTokenAction, sha256Hex, type PoidsDeps } from './poids-server'
import type { WeightEntry } from './poids'
import { avg7, fmtDelta, fmtKg, series, summarize } from '../src/engine/weight'

const NOW = Date.parse('2026-11-30T06:40:00Z') // 7 h 40 à Paris

describe('lecture d\'une pesée', () => {
  it('nombres : virgule, unité, texte', () => {
    expect(readNumber('72,4')).toBe(72.4)
    expect(readNumber('72.45 kg')).toBe(72.45)
    expect(readNumber(80)).toBe(80)
    expect(readNumber('abc')).toBeUndefined()
  })
  it('poids seul : date du jour à Paris, arrondi 0,1', () => {
    expect(parseWeight({ kg: '72,46' }, NOW)).toEqual({ ok: true, date: '2026-11-30', kg: 72.46 })
    expect(parseWeight({ kg: '76,95 kg' }, NOW)).toMatchObject({ kg: 76.95 }) // pas arrondi à 77
    expect(parseWeight('81.2', NOW)).toEqual({ ok: true, date: '2026-11-30', kg: 81.2 })
    expect(localDay(Date.parse('2026-11-30T23:30:00Z'))).toBe('2026-12-01') // 0 h 30 à Paris
  })
  it('date AAAA-MM-JJ ou ISO ; masse grasse en % ou en fraction', () => {
    expect(parseWeight({ poids: 70, date: '2026-11-29', fat: 0.182 }, NOW)).toEqual({ ok: true, date: '2026-11-29', kg: 70, fatPct: 18.2 })
    expect(parseWeight({ weight: 70, date: '2026-11-29T22:30:00Z', graisse: '21,3' }, NOW)).toMatchObject({ date: '2026-11-29', fatPct: 21.3 })
    expect(parseWeight({ weight: 70, date: '2026-11-29T23:30:00+00:00' }, NOW)).toMatchObject({ date: '2026-11-30' })
  })
  it('vide : « rien à faire » ; absurde : refusé', () => {
    expect(parseWeight({ kg: '' }, NOW)).toMatchObject({ ok: false, error: 'empty' })
    expect(parseWeight({}, NOW)).toMatchObject({ ok: false, error: 'empty' })
    expect(parseWeight({ kg: 7 }, NOW)).toMatchObject({ ok: false, error: 'invalid' })
    expect(parseWeight({ kg: 'lourd' }, NOW)).toMatchObject({ ok: false, error: 'invalid' })
    expect(parseWeight({ kg: 70, date: '30 nov. 2026' }, NOW)).toMatchObject({ ok: false, error: 'invalid' })
    expect(parseWeight({ kg: 70, date: '2026-12-05' }, NOW)).toMatchObject({ ok: false, error: 'invalid' })
    expect(parseWeight({ kg: 70, fat: 150 }, NOW)).toEqual({ ok: true, date: '2026-11-30', kg: 70 }) // masse grasse absurde ignorée
  })
})

function fakeDeps() {
  const tokens = new Map<string, string>() // hash → user
  const weights = new Map<string, WeightEntry>()
  const used = new Map<string, string>()
  const deps: PoidsDeps = {
    userFromJwt: async (j) => (j === 'jwt-u1' ? { id: 'u1' } : null),
    saveTokenHash: async (u, h) => { for (const [k, v] of tokens) if (v === u) tokens.delete(k); tokens.set(h, u) },
    deleteToken: async (u) => { for (const [k, v] of tokens) if (v === u) tokens.delete(k) },
    userFromTokenHash: async (h) => tokens.get(h) ?? null,
    markUsed: async (u, at) => { used.set(u, at) },
    upsertWeight: async (w) => { weights.set(w.id, w) },
    randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
    now: () => NOW,
  }
  return { deps, tokens, weights, used }
}

describe('clé de raccourci et réception', () => {
  it('créer une clé : affichée une fois, seule l\'empreinte est gardée', async () => {
    const { deps, tokens } = fakeDeps()
    expect((await handleTokenAction(deps, undefined, 'create')).status).toBe(401)
    const r = await handleTokenAction(deps, 'jwt-u1', 'create')
    const token = r.body.token as string
    expect(token).toMatch(/^mind_[\w-]{32}$/)
    expect([...tokens.keys()]).toEqual([await sha256Hex(token)])
    expect(JSON.stringify([...tokens])).not.toContain(token)
  })
  it('pesée reçue avec la clé ; nouvelle clé = l\'ancienne ne marche plus ; supprimer = plus rien', async () => {
    const { deps, weights, used } = fakeDeps()
    const t1 = (await handleTokenAction(deps, 'jwt-u1', 'create')).body.token as string
    const r = await handlePush(deps, t1, { kg: '72,4', fat: 0.19 })
    expect(r).toMatchObject({ status: 200, body: { ok: true, date: '2026-11-30', kg: 72.4 } })
    expect(weights.get('u1-2026-11-30')).toMatchObject({ clientId: 'u1', kg: 72.4, fatPct: 19, source: 'sante' })
    expect(used.get('u1')).toBeDefined()
    // même jour : la nouvelle remplace
    await handlePush(deps, t1, { kg: 72.1 })
    expect(weights.size).toBe(1)
    expect(weights.get('u1-2026-11-30')!.kg).toBe(72.1)
    const t2 = (await handleTokenAction(deps, 'jwt-u1', 'create')).body.token as string
    expect((await handlePush(deps, t1, { kg: 72 })).status).toBe(401)
    expect((await handlePush(deps, t2, { kg: 72 })).status).toBe(200)
    await handleTokenAction(deps, 'jwt-u1', 'revoke')
    expect((await handlePush(deps, t2, { kg: 72 })).status).toBe(401)
  })
  it('clé absente ou mal formée : 401 sans toucher la base ; jour sans pesée : 200 « rien à faire »', async () => {
    const { deps, weights } = fakeDeps()
    expect((await handlePush(deps, undefined, { kg: 70 })).status).toBe(401)
    expect((await handlePush(deps, 'eyJhbGciOi.jwt.supabase', { kg: 70 })).status).toBe(401)
    const t = (await handleTokenAction(deps, 'jwt-u1', 'create')).body.token as string
    expect(await handlePush(deps, t, { kg: '' })).toMatchObject({ status: 200, body: { skipped: true } })
    expect((await handlePush(deps, t, { kg: 'xx' })).status).toBe(400)
    expect(weights.size).toBe(0)
  })
})

describe('tendance', () => {
  const w = (date: string, kg: number): WeightEntry => ({ id: `u1-${date}`, clientId: 'u1', date, kg, source: 'manuel', at: '' })
  const list = [
    w('2026-11-01', 80), w('2026-11-02', 80.2), w('2026-11-03', 79.8), w('2026-11-05', 80),
    w('2026-11-20', 79), w('2026-11-21', 79.2), w('2026-11-23', 78.8),
    w('2026-11-27', 78.4), w('2026-11-28', 78.6), w('2026-11-30', 78.2),
  ]
  it('moyenne 7 jours : au moins 3 pesées', () => {
    expect(avg7(list, '2026-11-30')).toBe(78.4)
    expect(avg7(list, '2026-11-10')).toBeUndefined()
  })
  it('résumé : dernière pesée, écarts sur 7 et 30 jours', () => {
    const s = summarize(list, '2026-11-30')
    expect(s.last!.kg).toBe(78.2)
    expect(s.trend).toBe(78.4)
    expect(s.delta7).toBe(-0.6) // 79 → 78,4
    expect(s.count7).toBe(3)
    expect(summarize(list, '2026-12-05').delta30).toBeUndefined()
    expect(series(list, '2026-11-28', '2026-11-30').map((p) => p.kg)).toEqual([78.6, undefined, 78.2])
  })
  it('affichage', () => {
    expect(fmtKg(78.25)).toBe('78,25 kg')
    expect(fmtKg(77)).toBe('77,0 kg')
    expect(fmtKg(76.95)).toBe('76,95 kg')
    expect(fmtKg(72.4)).toBe('72,4 kg')
    expect(fmtDelta(-0.6)).toBe('−0,6 kg')
    expect(fmtDelta(1.2)).toBe('+1,2 kg')
  })
})
