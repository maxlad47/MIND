// Poids : carte de l'accueil, rubrique du profil, saisie d'une pesée, mise en place du raccourci iPhone (Apple Santé → MIND).
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { fmtDelta, fmtKg, summarize, weightsOf } from '@/engine/weight'
import { addDays, prettyDate, shortDate, todayISO } from '@/engine/utils'
import { createShortcutKey, revokeShortcutKey, shortcutUrl } from '@/lib/poids'
import { modulesOf, saveWeight, setModule, useDB, usesWeight } from '@/lib/store'
import { REMOTE } from '@/lib/supabase'
import { Button, Card, Chip, Group, Icon, Row, RowIcon, Sheet, Toggle, toast } from './kit'

export const WEIGHT = 'var(--weight)'
const input = 'w-full h-12 rounded-[14px] bg-surface2 px-4 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[17px] font-semibold num'
const num = (s: string) => Number(s.replace(',', '.'))

/** Saisir une pesée (aujourd'hui par défaut, ou hier / avant-hier). */
export function WeightEntrySheet({ open, onClose, clientId, last }: { open: boolean; onClose: () => void; clientId: string; last?: number }) {
  const today = todayISO()
  const [kg, setKg] = useState('')
  const [fat, setFat] = useState('')
  const [day, setDay] = useState(0)
  const close = () => { setKg(''); setFat(''); setDay(0); onClose() }
  const save = () => {
    const ok = saveWeight(clientId, addDays(today, -day), num(kg), fat.trim() ? num(fat) : undefined)
    if (!ok) { toast('Vérifie la valeur : poids entre 25 et 300 kg, masse grasse entre 2 et 75 %.'); return }
    toast('Pesée enregistrée'); close()
  }
  return (
    <Sheet open={open} onClose={close} title="Ajouter une pesée">
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">{['Aujourd\'hui', 'Hier', 'Avant-hier'].map((l, i) => <Chip key={l} active={day === i} color={WEIGHT} onClick={() => setDay(i)}>{l}</Chip>)}</div>
        <label className="text-[13.5px] text-muted font-medium">Poids (kg)
          <input className={input + ' mt-1.5'} inputMode="decimal" autoFocus placeholder={last ? String(last).replace('.', ',') : '72,5'} value={kg} onChange={(e) => setKg(e.target.value.replace(/[^\d,.]/g, '').slice(0, 5))} /></label>
        <label className="text-[13.5px] text-muted font-medium">Masse grasse (%, facultatif)
          <input className={input + ' mt-1.5'} inputMode="decimal" placeholder="—" value={fat} onChange={(e) => setFat(e.target.value.replace(/[^\d,.]/g, '').slice(0, 4))} /></label>
        <Button full color={WEIGHT} disabled={!kg} onClick={save}>Enregistrer</Button>
      </div>
    </Sheet>
  )
}

const STEPS: [string, string][] = [
  ['Dans l’app Renpho', 'Active le partage avec Apple Santé (poids, et masse grasse si tu veux). Fais une pesée pour qu’elle arrive dans Santé.'],
  ['Raccourcis → onglet « Raccourcis » → « + »', 'Nomme le raccourci « MIND Poids ».'],
  ['Action « Rechercher des échantillons de santé »', 'Touche « Steps » et cherche « Weight » (la liste est en anglais). Date de début : « est aujourd’hui ». Unité : kg. Trier par : Date de début. Ordre : décroissant. Limite : 1.'],
  ['Action « Obtenir le contenu de l’URL »', 'Attention, pas « Obtenir les URL de l’entrée ». Colle l’adresse MIND ci-dessous, rien d’autre dans ce champ. Touche « > » : Méthode POST, Corps de la requête JSON, « Ajouter nouveau champ » → Texte. À gauche (clé) tape kg ; à droite choisis la variable « Échantillons de Santé », touche-la et choisis « Valeur ».'],
  ['Teste avec ▶︎', 'Autorise l’accès à Santé (« Toujours autoriser »). Tu dois voir « Pesée reçue : … kg ».'],
  ['Onglet « Automatisation » → « + » → App', 'Choisis Renpho Health, « Est fermée ». Laisse « Automatisation » activé (ou choisis « Exécuter immédiatement »), puis ajoute l’action « Exécuter le raccourci » → MIND Poids.'],
  ['C’est fini', 'Chaque matin : pèse-toi, ouvre Renpho, ferme-la. Ton poids arrive dans MIND tout seul.'],
]

/** Relier la balance : création de la clé (affichée une seule fois), adresse à copier, pas à pas du raccourci. */
export function ShortcutSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const create = async () => {
    setBusy(true)
    const r = await createShortcutKey()
    setBusy(false)
    if (r.ok && typeof r.data.token === 'string') setUrl(shortcutUrl(r.data.token))
    else toast(r.message ?? 'Impossible de créer l\'adresse')
  }
  const copy = async () => { try { await navigator.clipboard.writeText(url); toast('Adresse copiée') } catch { toast('Copie impossible : sélectionne l\'adresse et copie-la') } }
  const revoke = async () => { const r = await revokeShortcutKey(); setUrl(''); toast(r.ok ? 'Adresse supprimée : le raccourci n\'envoie plus rien' : r.message ?? 'Erreur') }
  return (
    <Sheet open={open} onClose={() => { setUrl(''); onClose() }} title="Balance automatique" tall>
      <div className="flex flex-col gap-3">
        <p className="text-[14.5px] text-muted leading-snug">Ta balance Renpho envoie ton poids dans Apple Santé. Un raccourci iPhone le transmet ensuite à MIND dès que tu fermes l'app Renpho. À faire une seule fois, environ 5 minutes.</p>
        {STEPS.map(([t, s], i) => (
          <div key={i} className="flex gap-3.5 bg-surface2 rounded-[18px] p-3.5">
            <div className="w-8 h-8 rounded-full flex items-center justify-center font-bold shrink-0 text-black" style={{ background: WEIGHT }}>{i + 1}</div>
            <div className="min-w-0"><div className="font-semibold">{t}</div><div className="text-[14px] text-muted">{s}</div></div>
          </div>
        ))}
        {url ? (<>
          <div className="text-[13.5px] text-muted font-medium">Ton adresse MIND (personnelle, ne la partage pas)</div>
          <div className="bg-surface2 rounded-[14px] p-3 font-mono text-[12.5px] break-all select-all">{url}</div>
          <Button full color={WEIGHT} onClick={() => void copy()}><Icon name="share" size={18} /> Copier l'adresse</Button>
          <p className="text-[12.5px] text-muted">MIND ne la réaffichera pas. Perdue ? Crée-en une nouvelle : l'ancienne cessera de fonctionner, et il faudra la remplacer dans le raccourci.</p>
        </>) : (
          <Button full color={WEIGHT} disabled={busy} onClick={() => void create()}>{busy ? 'Création…' : 'Créer mon adresse MIND'}</Button>
        )}
        <Button full variant="secondary" onClick={() => void revoke()}>Supprimer mon adresse (arrête l'envoi)</Button>
      </div>
    </Sheet>
  )
}

/** Accueil : dernière pesée et tendance, ou invitation à se peser. Visible seulement si le module Poids est utilisé. */
export function WeightCard({ clientId }: { clientId: string }) {
  const db = useDB()
  const nav = useNavigate()
  const [entry, setEntry] = useState(false)
  if (!usesWeight(db, clientId)) return null
  const today = todayISO()
  const list = weightsOf(db.weights, clientId)
  const s = summarize(list, today)
  return (
    <>
      <Card className="p-4 mb-4" onClick={() => nav('/poids')}>
        <div className="flex items-center justify-between mb-1.5"><div className="t-over text-muted">Poids</div><Icon name="chevron" size={16} color="var(--faint)" /></div>
        {s.last ? (
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[24px] font-extrabold tracking-tight num leading-tight">{fmtKg(s.last.kg)}</div>
              <div className="text-[12.5px] text-muted">{s.last.date === today ? 'aujourd\'hui' : s.last.date === addDays(today, -1) ? 'hier' : shortDate(s.last.date)}</div>
            </div>
            {s.delta7 !== undefined && <div className="text-right shrink-0"><div className="text-[15px] font-bold num" style={{ color: WEIGHT }}>{fmtDelta(s.delta7)}</div><div className="text-[12px] text-muted whitespace-nowrap">tendance 7 jours</div></div>}
          </div>
        ) : <div className="text-[15px] text-muted">Pas encore de pesée</div>}
        {s.last?.date !== today && <div className="mt-3" onClick={(e) => e.stopPropagation()}><Button small full variant="tinted" color={WEIGHT} onClick={() => setEntry(true)}><Icon name="plus" size={16} /> Ajouter ma pesée du jour</Button></div>}
      </Card>
      <WeightEntrySheet open={entry} onClose={() => setEntry(false)} clientId={clientId} last={s.last?.kg} />
    </>
  )
}

/** Profil : activer le module Poids, ouvrir la page, relier la balance. */
export function WeightGroup({ userId }: { userId: string }) {
  const db = useDB()
  const nav = useNavigate()
  const [shortcut, setShortcut] = useState(false)
  const on = !!modulesOf(db, userId)?.poids
  const s = summarize(weightsOf(db.weights, userId), todayISO())
  return (
    <>
      <Group header="Poids" footer={on ? 'Ton coach voit tes pesées.' : 'Facultatif. Active-le pour suivre ton poids chaque jour (ton coach le verra).'}>
        <Row><RowIcon name="scale" color={WEIGHT} /><div className="flex-1 font-semibold">Suivre mon poids</div><Toggle checked={on} onChange={() => setModule(userId, 'poids', !on)} label="Suivre mon poids" /></Row>
        {on && <Row onClick={() => nav('/poids')}><RowIcon name="progress" color={WEIGHT} /><div className="flex-1 min-w-0"><div className="font-semibold">Mes pesées</div><div className="text-[13px] text-muted truncate">{s.last ? `${fmtKg(s.last.kg)} · ${prettyDate(s.last.date)}` : 'Aucune pour le moment'}</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>}
        {on && REMOTE && <Row onClick={() => setShortcut(true)}><RowIcon name="bolt" color={WEIGHT} /><div className="flex-1 min-w-0"><div className="font-semibold">Balance automatique</div><div className="text-[13px] text-muted">Renpho → Apple Santé → MIND</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>}
      </Group>
      <ShortcutSheet open={shortcut} onClose={() => setShortcut(false)} />
    </>
  )
}
