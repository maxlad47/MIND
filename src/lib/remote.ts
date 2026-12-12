// Synchronisation avec Supabase.
//
// Principe : l'app travaille toujours sur ses données locales (rapide, utilisable sans réseau). Après chaque
// modification, les éléments qui ont changé sont envoyés au serveur (table `records`, une ligne JSON par élément) ;
// les modifications des autres (le coach qui commente, le client qui valide une séance) arrivent en temps réel.
// En cas de conflit sur un même élément, la dernière écriture gagne ; une modification locale non encore envoyée
// n'est jamais écrasée par une donnée reçue.

import { useSyncExternalStore } from 'react'
import type { Adaptation, Checkin, GarminLink, GarminSettings, HealthDay, ImportedRun, ModuleSettings, Program, WeightEntry } from '@/engine/types'
import {
  dropLocalCache, emptyDB, getDB, purgeClient, replaceDB, setChangeHook, setPersistFailHook,
  type AppNotification, type Comment, type Consent, type DB, type Draft, type EditEntry, type Analysis, type PersonalRecord,
  type Profile, type QuestionnaireRow,
} from './store'
import { supabase } from './supabase'
import type { CustomFood, NutritionDay, NutritionSettings, Recipe } from '@/engine/nutrition'
import type { ManualRecord, RecordSettings } from '@/engine/records'

type Kind = 'q' | 'p' | 'ck' | 'ad' | 'ed' | 'c' | 'pr' | 'an' | 'dr' | 'n' | 'profile' | 'ir' | 'hd' | 'gs' | 'gl' | 'gh' | 'wt' | 'ms' | 'nu' | 'nd' | 'rc' | 'nf' | 'rk' | 'rs' | 'cs'

interface Ent { key: string; kind: Kind; id: string; owner: string; data: unknown }

// ------------------------------------------------------------------ état observable

export type Boot = 'booting' | 'ready'
export type SyncState = 'idle' | 'pending' | 'error'
let boot: Boot = 'booting'
let syncState: SyncState = 'idle'
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useBoot = (): Boot => useSyncExternalStore(subscribe, () => boot)
export const useSyncState = (): SyncState => useSyncExternalStore(subscribe, () => syncState)
const setBoot = (b: Boot) => { boot = b; emit() }
/**
 * Nombre de chargements depuis le serveur terminés. Les tâches automatiques (séances manquées, rattachement des courses…)
 * attendent le premier : lancées sur le cache d'un appareil resté sur une vieille version, elles renverraient tout le
 * programme périmé au serveur et effaceraient ce qui a été fait ailleurs entre-temps.
 */
let hydrations = 0
export const useHydrations = (): number => useSyncExternalStore(subscribe, () => hydrations)
export const hydrationCount = (): number => hydrations
const setSync = (s: SyncState) => { if (syncState !== s) { syncState = s; emit() } }

// ------------------------------------------------------------------ empreintes (détection des changements)

function stable(x: unknown): string {
  if (x === null || typeof x !== 'object') return JSON.stringify(x) ?? 'null'
  if (Array.isArray(x)) return '[' + x.map(stable).join(',') + ']'
  const o = x as Record<string, unknown>
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}'
}
/** cyrb53 : empreinte 53 bits (assez pour détecter un changement, sans garder tout le JSON en mémoire). */
function fp(str: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
const hashOf = (data: unknown) => fp(stable(data))

const SYNCED_KEY = 'mind.remote.synced.v1'
let synced = new Map<string, string>() // clé de l'élément → empreinte de la version connue du serveur
/**
 * Faux quand les empreintes enregistrées manquent ou sont illisibles. Sans elles, toute la copie locale passerait pour
 * « pas encore envoyée » et serait renvoyée telle quelle, écrasant sur le serveur ce qui a été fait ailleurs : `startSession`
 * repart alors des données du serveur.
 */
let syncedTrusted = true
function loadSynced() {
  try {
    const raw = localStorage.getItem(SYNCED_KEY)
    syncedTrusted = raw !== null
    synced = new Map(raw ? (JSON.parse(raw) as [string, string][]) : [])
  } catch { synced = new Map(); syncedTrusted = false }
}
/** La copie locale et ses empreintes vont ensemble : si l'une n'a pas pu être enregistrée, les deux sont retirées de l'appareil. */
function dropSavedState() {
  try { localStorage.removeItem(SYNCED_KEY) } catch { /* stockage indisponible */ }
  dropLocalCache()
}
function saveSynced() {
  try { localStorage.setItem(SYNCED_KEY, JSON.stringify([...synced])) } catch { dropSavedState() } // quota
}

// ------------------------------------------------------------------ éléments des données

type Coll = { list: (d: DB) => any[]; owner: (x: any) => string; sort?: (a: any, b: any) => number }
const desc = (f: string) => (a: any, b: any) => String(b[f]).localeCompare(String(a[f]))
const asc = (f: string) => (a: any, b: any) => String(a[f]).localeCompare(String(b[f]))
const COLL: Record<Exclude<Kind, 'dr'>, Coll> = {
  q: { list: (d) => d.questionnaires, owner: (x: QuestionnaireRow) => x.clientId },
  p: { list: (d) => d.programs, owner: (x: Program) => x.clientId },
  ck: { list: (d) => d.checkins, owner: (x: Checkin) => x.clientId, sort: asc('date') },
  ad: { list: (d) => d.adaptations, owner: (x: Adaptation) => x.clientId, sort: desc('date') },
  ed: { list: (d) => d.edits, owner: (x: EditEntry) => x.clientId, sort: desc('at') },
  c: { list: (d) => d.comments, owner: (x: Comment) => x.clientId, sort: asc('at') },
  pr: { list: (d) => d.records, owner: (x: PersonalRecord) => x.clientId, sort: asc('date') },
  an: { list: (d) => d.analyses, owner: (x: Analysis) => x.clientId, sort: desc('at') },
  // courses importées et santé du jour (écrites par la synchro Garmin ou par l'app), réglage FC max, statut de liaison (écrit par le serveur)
  ir: { list: (d) => d.importedRuns, owner: (x: ImportedRun) => x.clientId, sort: asc('startAt') },
  hd: { list: (d) => d.health, owner: (x: HealthDay) => x.clientId, sort: asc('date') },
  gs: { list: (d) => d.garminSettings, owner: (x: GarminSettings) => x.clientId },
  gl: { list: (d) => d.garminLinks, owner: (x: GarminLink) => x.clientId },
  gh: { list: (d) => d.googleLinks, owner: (x: GarminLink) => x.clientId },
  // pesées (écrites par le raccourci iPhone via le serveur, ou saisies dans l'app) et modules activés
  wt: { list: (d) => d.weights, owner: (x: WeightEntry) => x.clientId, sort: asc('date') },
  ms: { list: (d) => d.modules, owner: (x: ModuleSettings) => x.clientId },
  // diète : réglages, journal (un enregistrement par jour), recettes, aliments perso
  nu: { list: (d) => d.nutritionSettings, owner: (x: NutritionSettings) => x.clientId },
  nd: { list: (d) => d.nutritionDays, owner: (x: NutritionDay) => x.clientId, sort: asc('date') },
  rc: { list: (d) => d.recipes, owner: (x: Recipe) => x.clientId },
  nf: { list: (d) => d.customFoods, owner: (x: CustomFood) => x.clientId },
  // records : saisis à la main, et mouvements suivis
  rk: { list: (d) => d.manualRecords, owner: (x: ManualRecord) => x.clientId, sort: asc('date') },
  rs: { list: (d) => d.recordSettings, owner: (x: RecordSettings) => x.clientId },
  // accord RGPD (date + version du texte accepté)
  cs: { list: (d) => d.consents, owner: (x: Consent) => x.clientId },
  n: { list: (d) => d.notifications, owner: (x: AppNotification) => x.userId, sort: desc('at') },
  profile: { list: (d) => d.profiles, owner: (x: Profile) => x.id },
}
const KINDS = Object.keys(COLL) as Exclude<Kind, 'dr'>[]
/** Types écrits uniquement par le serveur (voir `records_guard` dans supabase/securite.sql). */
const SERVER_KINDS = new Set<Kind>(['gl', 'gh'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function entsOf(d: DB): Ent[] {
  const out: Ent[] = []
  for (const kind of KINDS) {
    const c = COLL[kind]
    for (const x of c.list(d)) out.push({ key: `${kind}:${x.id}`, kind, id: x.id, owner: c.owner(x), data: x })
  }
  for (const [cid, dr] of Object.entries(d.drafts)) out.push({ key: `dr:${cid}`, kind: 'dr', id: cid, owner: cid, data: dr })
  return out
}

function findLocal(d: DB, key: string): unknown | undefined {
  const i = key.indexOf(':')
  const kind = key.slice(0, i) as Kind, id = key.slice(i + 1)
  if (kind === 'dr') return d.drafts[id]
  return COLL[kind]?.list(d).find((x) => x.id === id)
}

/** Une modification locale pas encore envoyée : on ne l'écrase pas avec une donnée reçue. */
function hasUnpushed(d: DB, key: string): boolean {
  const local = findLocal(d, key)
  return local !== undefined && synced.get(key) !== hashOf(local)
}

function putLocal(d: DB, kind: Kind, id: string, data: unknown): void {
  if (kind === 'dr') { d.drafts[id] = data as Draft; return }
  const c = COLL[kind]
  const list = c.list(d)
  const i = list.findIndex((x) => x.id === id)
  if (i >= 0) list[i] = data
  else list.push(data)
  if (c.sort) list.sort(c.sort)
}
function removeLocal(d: DB, kind: Kind, id: string): void {
  if (kind === 'dr') { delete d.drafts[id]; return }
  const list = COLL[kind].list(d)
  const i = list.findIndex((x) => x.id === id)
  if (i >= 0) list.splice(i, 1)
}
const splitKey = (key: string) => { const i = key.indexOf(':'); return { kind: key.slice(0, i) as Kind, id: key.slice(i + 1) } }

// ------------------------------------------------------------------ profils (colonnes ↔ objet)

interface ProfileRow { id: string; role: 'coach' | 'client'; first_name: string; email: string; reminder_time: string; theme: Profile['theme']; notifications: boolean; onboarded: boolean; created_at: string }
const toProfile = (r: ProfileRow): Profile => ({
  id: r.id, role: r.role, firstName: r.first_name, email: r.email, reminderTime: (r.reminder_time ?? '18:00').slice(0, 5),
  theme: r.theme, notifications: r.notifications, createdAt: r.created_at, onboarded: r.onboarded,
})
const fromProfile = (p: Profile) => ({ first_name: p.firstName, reminder_time: p.reminderTime, theme: p.theme, notifications: p.notifications, onboarded: p.onboarded })

// ------------------------------------------------------------------ réception (chargement + temps réel)

interface RecRow { id: string; kind: Kind; client_id: string; data: unknown }
interface InboxRow { id: string; user_id: string; data: unknown }

/** Type connu de cette version de l'app (un type ajouté par une version plus récente est ignoré au lieu de tout bloquer). */
const known = (kind: string): kind is Kind => kind === 'dr' || kind === 'profile' || kind in COLL

/**
 * Ligne à ignorer : type inconnu, ou contenu qui désigne un autre client que le propriétaire de la ligne en base.
 * La RLS empêche d'écrire chez un autre, mais pas de glisser son identifiant dans le JSON : l'écran admin rangerait
 * alors la ligne (pesée, douleur, commentaire…) chez ce client-là.
 */
function rejected(kind: string, id: string, data: unknown, rowOwner: unknown): boolean {
  if (!known(kind)) return true
  if (kind === 'profile' || typeof rowOwner !== 'string') return false
  const owner = kind === 'dr' ? id : data && typeof data === 'object' ? COLL[kind].owner(data) : undefined
  return typeof owner === 'string' && owner.toLowerCase() !== rowOwner.toLowerCase()
}

function apply(d: DB, kind: Kind, id: string, data: unknown): void {
  putLocal(d, kind, id, data)
  synced.set(`${kind}:${id}`, hashOf(data))
}

function applyRemote(kind: Kind, id: string, data: unknown): void {
  const key = `${kind}:${id}`
  const d0 = getDB()
  if (hasUnpushed(d0, key)) return
  const cur = findLocal(d0, key)
  if (cur !== undefined && hashOf(cur) === hashOf(data)) { synced.set(key, hashOf(data)); return }
  const next = structuredClone(d0)
  apply(next, kind, id, data)
  replaceDB(next)
  saveSynced()
}
function deleteRemote(key: string): void {
  const d0 = getDB()
  synced.delete(key)
  if (findLocal(d0, key) === undefined || hasUnpushed(d0, key)) return
  const { kind, id } = splitKey(key)
  const next = structuredClone(d0)
  removeLocal(next, kind, id)
  replaceDB(next)
  saveSynced()
}

async function fetchAll<T>(table: string, filter?: (q: any) => any): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += 1000) {
    let q: any = supabase!.from(table).select('*')
    if (filter) q = filter(q)
    const { data, error } = await q.range(from, from + 999)
    if (error) throw error
    rows.push(...(data as T[]))
    if (!data || data.length < 1000) break
  }
  return rows
}

/** Charge tout ce que le compte a le droit de voir et le fusionne avec les données locales. */
async function hydrate(uid: string): Promise<boolean> {
  const [profiles, records, inbox] = await Promise.all([
    fetchAll<ProfileRow>('profiles'),
    fetchAll<RecRow>('records'),
    fetchAll<InboxRow>('inbox', (q) => q.eq('user_id', uid)),
  ])
  // compte supprimé par le coach (la session reste valable jusqu'à l'expiration du jeton) : on déconnecte
  if (!profiles.some((r) => r.id === uid)) {
    await supabase!.auth.signOut().catch(() => undefined)
    await endSession()
    return false
  }
  const d0 = getDB()
  const next = structuredClone(d0)
  const seen = new Set<string>()
  for (const r of profiles) {
    const key = `profile:${r.id}`
    seen.add(key)
    if (!hasUnpushed(d0, key)) apply(next, 'profile', r.id, toProfile(r))
  }
  for (const r of records) {
    const { kind, id } = splitKey(r.id)
    if (rejected(kind, id, r.data, r.client_id)) continue
    seen.add(r.id)
    if (!hasUnpushed(d0, r.id)) apply(next, kind, id, r.data)
  }
  for (const r of inbox) {
    const { id } = splitKey(r.id)
    if (rejected('n', id, r.data, r.user_id)) continue
    seen.add(r.id)
    if (!hasUnpushed(d0, r.id)) apply(next, 'n', id, r.data)
  }
  // éléments supprimés côté serveur et sans modification locale en attente
  for (const key of [...synced.keys()]) {
    if (seen.has(key)) continue
    if (hasUnpushed(d0, key)) continue
    const { kind, id } = splitKey(key)
    removeLocal(next, kind, id)
    synced.delete(key)
  }
  replaceDB(next)
  saveSynced()
  hydrations++
  emit()
  return true
}

let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null
function listen(uid: string): void {
  stopListening()
  channel = supabase!.channel(`mind-${uid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, (p: any) => {
      if (p.eventType === 'DELETE') { if (p.old?.id && known(splitKey(p.old.id).kind)) deleteRemote(p.old.id) }
      else if (p.new?.id) { const { kind, id } = splitKey(p.new.id); if (!rejected(kind, id, p.new.data, p.new.client_id)) applyRemote(kind, id, p.new.data) }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'inbox' }, (p: any) => {
      if (p.eventType === 'DELETE') { if (p.old?.id) deleteRemote(p.old.id) }
      else if (p.new && p.new.user_id === uid) { const { id } = splitKey(p.new.id); if (!rejected('n', id, p.new.data, p.new.user_id)) applyRemote('n', id, p.new.data) }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, (p: any) => {
      if (p.eventType === 'DELETE') { if (p.old?.id) profileGone(p.old.id, uid) }
      else if (p.new?.id) applyRemote('profile', p.new.id, toProfile(p.new as ProfileRow))
    })
    .subscribe()
}
function stopListening(): void {
  if (channel) { void supabase!.removeChannel(channel); channel = null }
}

// ------------------------------------------------------------------ suppression d'un client

/** Efface localement un client déjà supprimé sur le serveur, sans rien renvoyer (le serveur a tout effacé en cascade). */
function forgetClient(clientId: string): void {
  const d0 = getDB()
  if (!d0.profiles.some((p) => p.id === clientId)) return
  const next = structuredClone(d0)
  purgeClient(next, clientId)
  const kept = new Set(entsOf(next).map((e) => e.key))
  for (const e of entsOf(d0)) if (!kept.has(e.key)) synced.delete(e.key)
  replaceDB(next)
  saveSynced()
}

/** Un profil a disparu du serveur : c'est le mien → déconnexion ; sinon on oublie ce client. */
function profileGone(id: string, uid: string): void {
  if (id === uid) { void supabase!.auth.signOut().finally(() => void endSession()); return }
  forgetClient(id)
}

// ------------------------------------------------------------------ code d'invitation (coach)

const missingFn = (e: { code?: string; message: string }) => /could not find the function|does not exist|PGRST202/i.test(`${e.code} ${e.message}`)
const NOT_ENABLED = 'Invitation pas encore activée sur le serveur (supabase/securite.sql).'

/** Code à donner aux nouveaux clients. */
export async function getInviteCode(): Promise<{ code: string | null; error?: string }> {
  if (!supabase) return { code: null }
  const { data, error } = await supabase.rpc('invite_code')
  if (error) return { code: null, error: missingFn(error) ? NOT_ENABLED : 'Code indisponible pour le moment.' }
  return { code: (data as string | null) ?? null }
}
/** Nouveau code aléatoire : l'ancien ne permet plus de s'inscrire (les comptes déjà créés ne changent pas). */
export async function renewInviteCode(): Promise<{ code: string | null; error?: string }> {
  if (!supabase) return { code: null }
  const { data, error } = await supabase.rpc('set_invite_code', { code: null })
  if (error) return { code: null, error: missingFn(error) ? NOT_ENABLED : 'Impossible de changer le code. Réessaie.' }
  return { code: data as string }
}

/**
 * Accès officiel Garmin : Garmin exige d'être prévenu quand un compte lié est supprimé (désinscription). Au mieux : la suppression
 * continue même si Garmin ne répond pas (le serveur efface de toute façon les jetons avec le compte).
 */
async function deregisterGarmin(clientId: string, asCoach: boolean): Promise<void> {
  try {
    const { isStarterLink, unlinkGarminStarter } = await import('./garmin')
    if (!isStarterLink(getDB().garminLinks.find((g) => g.clientId === clientId))) return
    await unlinkGarminStarter(asCoach ? clientId : undefined)
  } catch { /* au mieux */ }
}

/** Le coach supprime définitivement un client (compte et données). Nécessite `supabase/suppression.sql`. */
export async function deleteClientRemote(clientId: string): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Pas de serveur.' }
  await pushNow().catch(() => undefined) // ce qui attend part avant (sinon un envoi en cours buterait sur le compte effacé)
  await deregisterGarmin(clientId, true)
  const { error } = await supabase.rpc('delete_client', { target: clientId })
  if (error) {
    console.warn('[sync] delete_client', error.message)
    if (/could not find the function|does not exist|PGRST202/i.test(`${error.code} ${error.message}`))
      return { ok: false, error: 'Suppression pas encore activée sur le serveur (supabase/suppression.sql).' }
    if (/fetch|network/i.test(error.message)) return { ok: false, error: 'Pas de connexion : réessaie dans un instant.' }
    return { ok: false, error: error.message || 'Suppression impossible. Réessaie.' }
  }
  forgetClient(clientId)
  return { ok: true }
}

/** L'utilisateur supprime son propre compte (et tout ce qui lui appartient). Nécessite `supabase/suppression.sql`. */
export async function deleteMyAccountRemote(): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Pas de serveur.' }
  if (timer) { clearTimeout(timer); timer = null } // rien à envoyer : tout va être effacé
  const me = getDB().sessionUserId
  if (me) await deregisterGarmin(me, false)
  const { error } = await supabase.rpc('delete_my_account')
  if (error) {
    console.warn('[sync] delete_my_account', error.message)
    if (missingFn(error)) return { ok: false, error: 'Suppression pas encore activée sur le serveur (supabase/suppression.sql).' }
    if (/fetch|network/i.test(error.message)) return { ok: false, error: 'Pas de connexion : réessaie dans un instant.' }
    return { ok: false, error: error.message || 'Suppression impossible. Réessaie.' }
  }
  await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined) // le compte n'existe plus côté serveur
  await endSession()
  return { ok: true }
}

// ------------------------------------------------------------------ envoi

let timer: ReturnType<typeof setTimeout> | null = null
let pushing = false
let again = false

function schedulePush(delay = 1200): void {
  if (!getDB().sessionUserId) return
  setSync('pending')
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { void pushNow() }, delay)
}

export async function pushNow(): Promise<void> {
  if (!supabase) return
  if (timer) { clearTimeout(timer); timer = null }
  if (pushing) { again = true; return }
  pushing = true
  let failed = false
  try {
    const d = getDB()
    const me = d.sessionUserId
    if (!me) return
    const ents = entsOf(d)
    const hashes = new Map(ents.map((e) => [e.key, hashOf(e.data)]))
    const changed = ents.filter((e) => synced.get(e.key) !== hashes.get(e.key) && (UUID.test(e.owner)))
    const gone = [...synced.keys()].filter((k) => !hashes.has(k) && !k.startsWith('profile:'))

    // le statut de liaison Garmin est écrit par le serveur seul (refusé par la base) : jamais renvoyé par l'app
    for (const e of changed.filter((x) => SERVER_KINDS.has(x.kind))) synced.set(e.key, hashes.get(e.key)!)
    const records = changed.filter((e) => e.kind !== 'n' && e.kind !== 'profile' && !SERVER_KINDS.has(e.kind))
    for (let i = 0; i < records.length; i += 30) {
      const chunk = records.slice(i, i + 30)
      const { error } = await supabase.from('records').upsert(
        chunk.map((e) => ({ id: e.key, client_id: e.owner, kind: e.kind, data: e.data as object, updated_at: new Date().toISOString() })),
      )
      if (error) { failed = true; console.warn('[sync] records', error.message) } else chunk.forEach((e) => synced.set(e.key, hashes.get(e.key)!))
    }

    for (const e of changed.filter((x) => x.kind === 'n')) {
      let error: { code?: string; message: string } | null = null
      if (synced.has(e.key)) ({ error } = await supabase.from('inbox').update({ data: e.data as object, updated_at: new Date().toISOString() }).eq('id', e.key))
      else {
        ({ error } = await supabase.from('inbox').insert({ id: e.key, user_id: e.owner, data: e.data as object }))
        if (error?.code === '23505') ({ error } = await supabase.from('inbox').update({ data: e.data as object }).eq('id', e.key))
      }
      if (error) { failed = true; console.warn('[sync] inbox', error.message) } else synced.set(e.key, hashes.get(e.key)!)
    }

    for (const e of changed.filter((x) => x.kind === 'profile')) {
      const { error } = await supabase.from('profiles').update(fromProfile(e.data as Profile)).eq('id', e.id)
      if (error) { failed = true; console.warn('[sync] profile', error.message) } else synced.set(e.key, hashes.get(e.key)!)
    }

    const delRec = gone.filter((k) => !k.startsWith('n:'))
    if (delRec.length) {
      const { error } = await supabase.from('records').delete().in('id', delRec)
      if (error) { failed = true; console.warn('[sync] delete', error.message) } else delRec.forEach((k) => synced.delete(k))
    }
    const delInbox = gone.filter((k) => k.startsWith('n:'))
    if (delInbox.length) {
      const { error } = await supabase.from('inbox').delete().in('id', delInbox)
      if (error) failed = true; else delInbox.forEach((k) => synced.delete(k))
    }

    // les notifications destinées à quelqu'un d'autre sont parties : on ne les garde pas dans les données locales
    const d2 = getDB()
    const foreign = d2.notifications.filter((n) => n.userId !== me && synced.has(`n:${n.id}`))
    if (foreign.length) {
      const next = structuredClone(d2)
      next.notifications = next.notifications.filter((n) => !foreign.some((f) => f.id === n.id))
      foreign.forEach((n) => synced.delete(`n:${n.id}`))
      replaceDB(next)
    }
    saveSynced()
  } catch (e) {
    failed = true
    console.warn('[sync]', e)
  } finally {
    pushing = false
  }
  if (failed) { setSync('error'); timer = setTimeout(() => { void pushNow() }, 8000) }
  else if (again) { again = false; void pushNow() }
  else {
    // une modification a pu arriver pendant l'envoi
    const d = getDB()
    const pending = entsOf(d).some((e) => UUID.test(e.owner) && synced.get(e.key) !== hashOf(e.data))
    if (pending) schedulePush(300); else setSync('idle')
  }
}

// ------------------------------------------------------------------ session

let started: string | null = null

async function startSession(uid: string): Promise<void> {
  if (started === uid) return
  started = uid
  const cached = getDB()
  // autre compte sur cet appareil, ou empreintes perdues (copie locale invérifiable) : on repart de zéro, puis du serveur
  if (cached.sessionUserId !== uid || !syncedTrusted) {
    synced = new Map()
    replaceDB({ ...emptyDB(), sessionUserId: uid })
    saveSynced()
  }
  syncedTrusted = true
  try {
    if (!(await hydrate(uid))) return
  } catch (e) {
    console.warn('[sync] chargement impossible (hors ligne ?)', e)
    setSync('error')
  }
  if (getDB().sessionUserId !== uid) replaceDB({ ...getDB(), sessionUserId: uid })
  listen(uid)
  void pushNow() // envoie d'éventuelles modifications faites hors ligne
}

async function endSession(): Promise<void> {
  started = null
  hydrations = 0
  stopListening()
  if (timer) { clearTimeout(timer); timer = null }
  synced = new Map()
  try { localStorage.removeItem(SYNCED_KEY) } catch { /* ok */ }
  replaceDB(emptyDB())
  setSync('idle')
}

/** Longueur minimale d'un NOUVEAU mot de passe (les comptes existants se connectent comme avant). */
export const MIN_PASSWORD = 8
const FR_ERRORS: [RegExp, string][] = [
  [/invalid login credentials/i, 'Email ou mot de passe incorrect.'],
  [/already registered|already been registered/i, 'Un compte existe déjà avec cet email. Connecte-toi plutôt.'],
  [/password should be at least/i, `Le mot de passe doit contenir au moins ${MIN_PASSWORD} caractères.`],
  [/database error saving new user/i, 'Code d\'invitation incorrect : demande-le à ton coach.'],
  [/same.*password|different from the old/i, 'Choisis un mot de passe différent de l\'ancien.'],
  [/valid email|invalid email/i, 'Cette adresse email ne semble pas valide.'],
  [/email not confirmed/i, 'Email pas encore confirmé : ouvre le lien reçu par mail.'],
  [/rate limit|too many/i, 'Trop de tentatives : réessaie dans quelques minutes.'],
  [/fetch|network/i, 'Pas de connexion : réessaie dans un instant.'],
]
const frError = (m: string) => FR_ERRORS.find(([re]) => re.test(m))?.[1] ?? 'Une erreur est survenue. Réessaie.'

export async function remoteSignIn(email: string, password: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase!.auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
  if (error || !data.user) return { ok: false, error: frError(error?.message ?? '') }
  await startSession(data.user.id)
  return { ok: true }
}

const appUrl = (): string | undefined => (typeof location === 'undefined' ? undefined : location.origin + location.pathname)

export async function remoteSignUp(email: string, password: string, firstName: string, inviteCode = ''): Promise<{ ok: boolean; error?: string }> {
  const e = email.trim().toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(e)) return { ok: false, error: 'Cette adresse email ne semble pas valide.' }
  if (password.length < MIN_PASSWORD) return { ok: false, error: `Le mot de passe doit contenir au moins ${MIN_PASSWORD} caractères.` }
  const { data, error } = await supabase!.auth.signUp({
    email: e, password,
    options: { data: { first_name: firstName.trim(), invite_code: inviteCode.trim().toUpperCase() }, emailRedirectTo: appUrl() },
  })
  if (error) return { ok: false, error: frError(error.message) }
  if (!data.session || !data.user) return { ok: false, error: 'Compte créé : confirme ton email grâce au lien reçu, puis connecte-toi.' }
  await startSession(data.user.id)
  return { ok: true }
}

/** Mot de passe oublié : envoie le lien de réinitialisation (même réponse que le compte existe ou non). */
export async function remoteResetPassword(email: string): Promise<{ ok: boolean; error?: string }> {
  const e = email.trim().toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(e)) return { ok: false, error: 'Cette adresse email ne semble pas valide.' }
  const { error } = await supabase!.auth.resetPasswordForEmail(e, { redirectTo: appUrl() })
  if (error && !/user not found/i.test(error.message)) return { ok: false, error: frError(error.message) }
  return { ok: true }
}

/** Nouveau mot de passe, après ouverture du lien reçu par mail (la session vient du lien). */
export async function remoteUpdatePassword(password: string): Promise<{ ok: boolean; error?: string }> {
  if (password.length < MIN_PASSWORD) return { ok: false, error: `Le mot de passe doit contenir au moins ${MIN_PASSWORD} caractères.` }
  const { error } = await supabase!.auth.updateUser({ password })
  if (error) return { ok: false, error: /session|jwt|token/i.test(error.message) ? 'Ce lien a expiré : redemande un lien depuis l\'écran de connexion.' : frError(error.message) }
  return { ok: true }
}

// ------------------------------------------------------------------ liens reçus par mail (confirmation, mot de passe oublié)

export interface AuthFlow { recovery: boolean; linkError?: string }
let authFlow: AuthFlow = { recovery: false }
const setAuthFlow = (f: AuthFlow) => { authFlow = f; emit() }
export const useAuthFlow = (): AuthFlow => useSyncExternalStore(subscribe, () => authFlow)
export const finishRecovery = (): void => setAuthFlow({ recovery: false })
export const clearLinkError = (): void => { if (authFlow.linkError) setAuthFlow({ ...authFlow, linkError: undefined }) }
const LINK_EXPIRED = 'Ce lien a expiré ou a déjà servi. Redemande-en un depuis l\'écran de connexion.'

export type AuthLink = { tokens?: { access_token: string; refresh_token: string }; type?: string; error?: string }
/**
 * Le lien d'un mail Supabase revient avec `#access_token=…&type=recovery` (ou `#error=…`). L'app utilise des routes en `#/…` :
 * on lit ces paramètres et on nettoie l'adresse avant que le routeur ne les prenne pour une page.
 */
export function readAuthLink(hash: string): AuthLink | null {
  const h = hash.replace(/^#\/?/, '')
  if (!/(^|&)(access_token|error|error_code)=/.test(h)) return null
  const q = new URLSearchParams(h)
  if (q.get('error') || q.get('error_code')) return { error: q.get('error_code') ?? q.get('error') ?? 'erreur' }
  const access_token = q.get('access_token'), refresh_token = q.get('refresh_token')
  return access_token && refresh_token ? { tokens: { access_token, refresh_token }, type: q.get('type') ?? undefined } : { error: 'lien incomplet' }
}

export async function remoteSignOut(): Promise<void> {
  try { await pushNow() } catch { /* on déconnecte quand même */ }
  await supabase!.auth.signOut()
  await endSession()
}

/**
 * Retour au premier plan ou au réseau : envoie ce qui attend, puis recharge tout. Une app iPhone en veille ne reçoit pas
 * le temps réel : sans ce rechargement, elle travaillerait sur une copie périmée et l'enverrait au prochain changement.
 */
let refreshing = false
export async function refreshRemote(): Promise<void> {
  const uid = started
  if (!supabase || !uid || refreshing) return
  refreshing = true
  try {
    await pushNow()
    if (await hydrate(uid)) listen(uid) // le canal temps réel a pu être coupé pendant la veille
  } catch (e) {
    console.warn('[sync] rechargement impossible (hors ligne ?)', e)
  } finally {
    refreshing = false
  }
}

/** À appeler une fois au démarrage de l'app. */
export async function initRemote(): Promise<void> {
  if (!supabase) { hydrations = 1; setBoot('ready'); return }
  // avant tout `await` : l'adresse est nettoyée avant le premier rendu du routeur
  const link = typeof location === 'undefined' ? null : readAuthLink(location.hash)
  if (link) history.replaceState(null, '', location.pathname + location.search + '#/')
  loadSynced()
  setChangeHook(() => schedulePush())
  setPersistFailHook(() => { try { localStorage.removeItem(SYNCED_KEY) } catch { /* stockage indisponible */ } })
  let hiddenAt = 0
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); void pushNow() }
    else if (hiddenAt && Date.now() - hiddenAt > 20_000) void refreshRemote()
  })
  window.addEventListener('pagehide', () => { void pushNow() })
  window.addEventListener('online', () => { void refreshRemote() })
  supabase.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT' && started) void endSession() })
  if (link?.error) setAuthFlow({ recovery: false, linkError: LINK_EXPIRED })
  else if (link?.tokens) {
    const { error } = await supabase.auth.setSession(link.tokens).catch((e: Error) => ({ error: e }))
    if (error) setAuthFlow({ recovery: false, linkError: LINK_EXPIRED })
    else if (link.type === 'recovery') setAuthFlow({ recovery: true })
  }
  try {
    const { data } = await supabase.auth.getSession()
    if (data.session) {
      // ouverture instantanée avec le cache, le chargement se termine en arrière-plan
      const cachedOk = getDB().sessionUserId === data.session.user.id && getDB().profiles.length > 0
      if (cachedOk) { setBoot('ready'); await startSession(data.session.user.id) }
      else { await startSession(data.session.user.id) }
    } else if (getDB().sessionUserId) await endSession()
  } catch (e) {
    console.warn('[sync] démarrage', e)
  }
  setBoot('ready')
}
