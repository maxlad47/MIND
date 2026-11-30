// Poids : types et lecture tolérante d'une pesée (raccourci iPhone ou saisie dans l'app). Partagé par l'app et l'Edge Function.

/** Une pesée par jour et par personne (la dernière du jour remplace la précédente). */
export interface WeightEntry {
  /** `${clientId}-${date}` */
  id: string
  clientId: string
  /** Jour local AAAA-MM-JJ. */
  date: string
  kg: number
  /** Masse grasse en %, si la balance la donne. */
  fatPct?: number
  source: 'sante' | 'manuel'
  /** Moment de réception (ISO). */
  at: string
}

/** Modules optionnels activés par chaque personne. Le coach voit les données de tous ceux qui les utilisent. */
export interface ModuleSettings {
  id: string
  clientId: string
  poids?: boolean
  nutrition?: boolean
}

export const KG_MIN = 25
export const KG_MAX = 300

/** « 72,4 », « 72.4 kg », 72.4 → 72.4. */
export function readNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v !== 'string') return undefined
  const m = v.replace(/\s/g, '').replace(',', '.').match(/-?\d+(\.\d+)?/)
  return m ? Number(m[0]) : undefined
}
const round1 = (n: number) => Math.round(n * 10) / 10
/** Poids au centième : les balances pèsent à 50 g près (76,95 kg ne doit pas devenir 77). */
const round2 = (n: number) => Math.round(n * 100) / 100

/** Jour local (AAAA-MM-JJ) d'un instant, dans un fuseau donné. */
export function localDay(ms: number, timeZone = 'Europe/Paris'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
}

/** Date envoyée par le raccourci : « 2026-11-30 », ISO complet, ou absente (= aujourd'hui). Toute autre forme est refusée. */
export function readDate(v: unknown, now: number, timeZone?: string): string | undefined {
  if (v === undefined || v === null || v === '') return localDay(now, timeZone)
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const t = Date.parse(s); return Number.isNaN(t) ? undefined : /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? localDay(t, timeZone) : s.slice(0, 10) }
  return undefined
}

export type ParsedWeight = { ok: true; date: string; kg: number; fatPct?: number } | { ok: false; error: 'empty' | 'invalid'; message: string }

/**
 * Pesée reçue : `{ kg | poids | weight | value, fat | graisse, date }`. Poids vide : pas d'erreur bruyante (le raccourci tourne aussi
 * les jours sans pesée). Une date future de plus d'un jour ou de plus d'un an est refusée.
 */
export function parseWeight(body: unknown, now: number, timeZone?: string): ParsedWeight {
  const o = (body && typeof body === 'object' ? body : { kg: body }) as Record<string, unknown>
  const raw = o.kg ?? o.poids ?? o.weight ?? o.value
  if (raw === undefined || raw === null || raw === '') return { ok: false, error: 'empty', message: 'Aucune pesée reçue.' }
  const kg = readNumber(raw)
  if (kg === undefined || kg < KG_MIN || kg > KG_MAX) return { ok: false, error: 'invalid', message: `Poids illisible : ${String(raw).slice(0, 20)}. Il faut un nombre en kg.` }
  const date = readDate(o.date, now, timeZone)
  if (!date) return { ok: false, error: 'invalid', message: 'Date illisible : envoie-la au format AAAA-MM-JJ, ou rien du tout.' }
  const today = localDay(now, timeZone)
  const dayMs = (d: string) => Date.parse(d + 'T00:00:00Z')
  if (dayMs(date) - dayMs(today) > 86400000 || dayMs(today) - dayMs(date) > 366 * 86400000) return { ok: false, error: 'invalid', message: 'Date hors période.' }
  const fatRaw = readNumber(o.fat ?? o.graisse ?? o.fatPct)
  const fatPct = fatRaw !== undefined && fatRaw > 0 && fatRaw < 1 ? round1(fatRaw * 100) : fatRaw // Santé donne parfois 0,182 pour 18,2 %
  return { ok: true, date, kg: round2(kg), ...(fatPct !== undefined && fatPct >= 2 && fatPct <= 75 ? { fatPct: round1(fatPct) } : {}) }
}

export const weightIdOf = (clientId: string, date: string) => `${clientId}-${date}`
