import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { clientsOf, currentUser, summarizeClient, useDB, type DB, type Profile } from '@/lib/store'
import type { Program } from '@/engine/types'
import { isLibre } from '@/engine/libre'
import { shortDate } from '@/engine/utils'
import { motion } from 'framer-motion'
import { Button, Card, Cover, EmptyState, Icon, Page, spring, toast } from '@/ui/kit'
import { getInviteCode, renewInviteCode } from '@/lib/remote'
import { REMOTE } from '@/lib/supabase'

/** Ce que suit un utilisateur, en quelques mots (pas de statut de suivi : la vue admin sert à aider, pas à surveiller). */
export function programLabel(p?: Program): string {
  if (!p) return 'Sans programme'
  if (isLibre(p)) return p.type === 'mixte' ? 'Muscu libre + course MIND' : 'Mode libre'
  return p.type === 'mixte' ? 'Muscu + course' : p.type === 'course' ? 'Course' : 'Musculation'
}

export interface AdminUser { profile: Profile; program?: Program; lastDone?: string }

/** Tous les comptes sauf le sien, par prénom. */
export function adminUsers(db: DB, meId: string): AdminUser[] {
  return clientsOf(db).filter((c) => c.id !== meId).map((c) => {
    const s = summarizeClient(db, c)
    return { profile: c, program: s.program, lastDone: s.lastDone }
  }).sort((a, b) => a.profile.firstName.localeCompare(b.profile.firstName))
}

function sportsOf(p?: Program): ('muscu' | 'course')[] {
  return p ? (p.type === 'mixte' ? ['muscu', 'course'] : [p.type === 'course' ? 'course' : 'muscu']) : ['muscu']
}

function UserCard({ u, onClick, i = 0 }: { u: AdminUser; onClick: () => void; i?: number }) {
  return (
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: Math.min(i, 6) * 0.05 }}>
      <Card onClick={onClick} className="p-3 flex items-center gap-3.5">
        <Cover seed={u.profile.id} sports={sportsOf(u.program)} className="rounded-[20px] shrink-0" style={{ width: 66, height: 66, boxShadow: 'var(--shadow-cover)' }}>
          <div className="absolute inset-0 flex items-center justify-center text-white text-[28px] font-extrabold" style={{ textShadow: '0 2px 10px rgba(0,0,0,.3)' }}>{u.profile.firstName[0]}</div>
        </Cover>
        <div className="flex-1 min-w-0">
          <div className="text-[18px] font-extrabold tracking-tight truncate">{u.profile.firstName}</div>
          <div className="text-[13px] text-muted mt-0.5 truncate">{programLabel(u.program)}</div>
          <div className="text-[13px] text-muted truncate">{u.lastDone ? `Dernière séance : ${shortDate(u.lastDone)}` : 'Aucune séance pour le moment'}</div>
        </div>
        <Icon name="chevron" size={18} color="var(--faint)" />
      </Card>
    </motion.div>
  )
}

/** Code d'invitation à donner aux nouveaux clients : sans lui, personne ne peut créer de compte. */
function InviteCard() {
  const [code, setCode] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void getInviteCode().then((r) => { setCode(r.code); setErr(r.error ?? '') }) }, [])
  const url = location.origin + location.pathname
  const share = async () => {
    if (!code) return
    const text = `Rejoins-moi sur MIND : ${url}
Touche « Créer un compte » et entre le code d'invitation ${code}.`
    try {
      if (navigator.share) await navigator.share({ text })
      else { await navigator.clipboard.writeText(text); toast('Invitation copiée') }
    } catch { /* partage annulé */ }
  }
  const renew = async () => {
    if (busy || !confirm("Créer un nouveau code ? L'ancien ne permettra plus de s'inscrire (les comptes déjà créés ne changent pas).")) return
    setBusy(true)
    const r = await renewInviteCode()
    setBusy(false)
    if (r.code) { setCode(r.code); toast('Nouveau code créé') } else toast(r.error ?? 'Impossible de changer le code')
  }
  return (
    <Card className="p-4 mb-5">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0" style={{ background: 'color-mix(in srgb, var(--accent) 18%, transparent)', color: 'var(--accent)' }}><Icon name="users" size={21} /></div>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] text-muted font-semibold">Code d'invitation</div>
          {code ? <div className="text-[24px] font-extrabold tracking-[0.12em] num select-all">{code}</div>
            : <div className="text-[14px] text-muted leading-snug">{err || 'Chargement…'}</div>}
        </div>
      </div>
      {code && <>
        <p className="text-[13px] text-muted leading-snug mt-2">Sans ce code, personne ne peut créer de compte MIND. Donne-le seulement aux personnes que tu invites.</p>
        <div className="flex gap-2 mt-3">
          <Button small onClick={() => void share()}>Inviter quelqu'un</Button>
          <Button small variant="secondary" disabled={busy} onClick={() => void renew()}>Nouveau code</Button>
        </div>
      </>}
    </Card>
  )
}

/** La liste des comptes, ouverte depuis Profil → Administration. */
export default function AdminPage() {
  const db = useDB()
  const nav = useNavigate()
  const me = currentUser(db)!
  const list = adminUsers(db, me.id)
  return (
    <Page title="Utilisateurs" subtitle={`${list.length} compte${list.length > 1 ? 's' : ''}`} back="/app/profile" tabbed={false}>
      {REMOTE && <InviteCard />}
      {list.length === 0 ? <EmptyState icon="users" color="var(--muscu)" title="Aucun utilisateur pour l'instant" text={REMOTE ? "Donne ton code d'invitation : dès qu'une personne crée son compte avec, elle apparaît ici." : "Dès qu'une personne crée un compte MIND, elle apparaît ici automatiquement."} /> : (
        <div className="flex flex-col gap-3">{list.map((u, i) => <UserCard key={u.profile.id} i={i} u={u} onClick={() => nav(`/coach/client/${u.profile.id}`)} />)}</div>
      )}
    </Page>
  )
}
