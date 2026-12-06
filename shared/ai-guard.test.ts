import { describe, expect, it } from 'vitest'
import { AI_GLOBAL_DAY, AI_MAX_BODY, AI_PER_USER_DAY, guardAI, sameSecret, type AIGuardDeps } from './ai-guard'

const JWT = 'aaa.bbb.ccc'
const NOW = Date.parse('2026-12-06T12:00:00Z')

function deps(calls: { userId: string; at: number }[] = []): AIGuardDeps & { calls: typeof calls } {
  return {
    calls,
    async userFromJwt(jwt) { return jwt === JWT ? { id: 'u1' } : null },
    async countCalls(userId, since) { return calls.filter((c) => (!userId || c.userId === userId) && c.at >= Date.parse(since)).length },
    async recordCall(userId) { calls.push({ userId, at: NOW }) },
    now: () => NOW,
  }
}

describe('garde des fonctions IA', () => {
  it('refuse sans session : ni rien, ni la clé publique du site, ni un jeton inconnu', async () => {
    const d = deps()
    expect(await guardAI(d, undefined, '{}')).toMatchObject({ ok: false, status: 401 })
    expect(await guardAI(d, 'sb_publishable_xxxxxxxx', '{}')).toMatchObject({ ok: false, status: 401 })
    expect(await guardAI(d, 'x.y.z', '{}')).toMatchObject({ ok: false, status: 401 })
    expect(d.calls).toHaveLength(0)
  })

  it('accepte un compte connecté et note l’appel', async () => {
    const d = deps()
    expect(await guardAI(d, JWT, '{"weekN":2}')).toEqual({ ok: true, userId: 'u1', body: { weekN: 2 } })
    expect(d.calls).toHaveLength(1)
  })

  it('refuse un corps trop gros ou qui n’est pas un objet JSON', async () => {
    const d = deps()
    expect(await guardAI(d, JWT, JSON.stringify({ x: 'a'.repeat(AI_MAX_BODY) }))).toMatchObject({ ok: false, status: 413 })
    expect(await guardAI(d, JWT, 'pas du json')).toMatchObject({ ok: false, status: 400 })
    expect(await guardAI(d, JWT, '[1,2]')).toMatchObject({ ok: false, status: 400 })
    expect(d.calls).toHaveLength(0)
  })

  it('quota par compte sur 24 h glissantes', async () => {
    const old = Array.from({ length: AI_PER_USER_DAY }, () => ({ userId: 'u1', at: NOW - 25 * 3600e3 }))
    expect((await guardAI(deps(old), JWT, '{}')).ok).toBe(true)
    const recent = Array.from({ length: AI_PER_USER_DAY }, () => ({ userId: 'u1', at: NOW - 3600e3 }))
    expect(await guardAI(deps(recent), JWT, '{}')).toMatchObject({ ok: false, status: 429 })
  })

  it('plafond global, tous comptes confondus', async () => {
    const others = Array.from({ length: AI_GLOBAL_DAY }, (_, i) => ({ userId: `x${i}`, at: NOW - 60e3 }))
    expect(await guardAI(deps(others), JWT, '{}')).toMatchObject({ ok: false, status: 429 })
  })

  it('une panne du compteur bloque l’appel (jamais d’appel non compté)', async () => {
    const d = { ...deps(), async recordCall() { throw new Error('table absente') } }
    await expect(guardAI(d, JWT, '{}')).rejects.toThrow()
  })

  it('comparaison de secret', () => {
    expect(sameSecret('abc', 'abc')).toBe(true)
    expect(sameSecret('abc', 'abd')).toBe(false)
    expect(sameSecret('abc', 'abcd')).toBe(false)
    expect(sameSecret(undefined, 'abc')).toBe(false)
    expect(sameSecret('', '')).toBe(false)
  })
})
