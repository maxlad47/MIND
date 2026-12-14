// Profil → « Montre » : FC max, liaison Garmin (accès officiel, en un clic), délier,
// liaison Google Health en un clic (Fitbit, Pixel Watch), import .FIT.
import { useState } from 'react'
import { fmtKm } from '@/engine/utils'
import { connectGoogleHealth, fmtAgo, GARMIN_STARTER, GOOGLE_HEALTH, isStarterLink, sendWorkouts, startGarminOAuth, syncGoogleHealth, unlinkGarminStarter, unlinkGoogleHealth, useWorkoutsAllowed, useWorkoutSync, workoutsOf, type CallResult } from '@/lib/garmin'
import { forgetGarminData, googleLinkOf, linkOf, setMaxHr, useDB } from '@/lib/store'
import { REMOTE } from '@/lib/supabase'
import { Button, Group, Icon, Row, RowIcon, Sheet, toast } from './kit'
import { FitImportSheet, maxHrOf } from './runs'

export function WatchGroup({ userId, canEditMaxHr = true }: { userId: string; canEditMaxHr?: boolean }) {
  const db = useDB()
  const me = db.profiles.find((p) => p.id === userId)!
  const link = linkOf(db, userId)
  const mh = maxHrOf(db, userId)
  const [unlinking, setUnlinking] = useState<'garmin' | 'google' | null>(null)
  const [fit, setFit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [hr, setHr] = useState('')
  const ws = useWorkoutSync()
  const starter = REMOTE && GARMIN_STARTER
  const viaStarter = isStarterLink(link)
  const state = link?.state ?? 'non_liee'
  // envoi des séances : seulement pour les comptes ouverts côté serveur (verrou des essais)
  const workoutsOpen = useWorkoutsAllowed(starter && viaStarter && state === 'liee')
  const gLink = googleLinkOf(db, userId)
  const google = REMOTE && GOOGLE_HEALTH
  const gState = gLink?.state ?? 'non_liee'
  // une seule montre à la fois à l'écran : quand l'une est liée, on ne propose plus l'autre ; un ancien état de liaison (sans « via: starter ») ne compte pas
  const free = (s: string) => s !== 'liee' && s !== 'a_renouveler'
  const none = (free(state) || !viaStarter) && free(gState)
  // pas d'autorisation du coach : chacun peut lier sa montre
  const showGarminInvite = starter && none
  const showGoogleInvite = google && none

  const sync = async () => {
    setBusy(true)
    const r = await syncGoogleHealth('manual')
    setBusy(false)
    toast(r.ok
      ? r.data.state === 'reessai' ? (typeof r.data.message === 'string' ? r.data.message : 'Google ne répond pas pour l\'instant : MIND réessaie tout seul.')
        : Number(r.data.imported) > 0 ? 'Sortie reçue' : 'Synchronisation faite : rien de nouveau chez Google pour l\'instant.'
      : r.message ?? 'Synchronisation impossible')
  }
  const connectGarmin = async () => {
    setBusy(true)
    const r: CallResult = await startGarminOAuth() // en cas de succès, la page part vers Garmin
    if (!r.ok) { setBusy(false); toast(r.message ?? 'Liaison impossible') }
  }
  const sendNow = async () => {
    const { items, today, sig } = workoutsOf(db, userId)
    const r = await sendWorkouts(items, today, sig)
    toast(r.ok ? (typeof r.data.message === 'string' ? r.data.message : items.length ? 'Séances envoyées : elles arrivent sur ta montre à sa prochaine synchro.' : 'Aucune séance de course dans les 7 prochains jours.') : r.message ?? 'Envoi impossible')
  }
  const connectGoogle = async () => {
    setBusy(true)
    const r: CallResult = await connectGoogleHealth() // en cas de succès, la page part vers Google
    if (!r.ok) { setBusy(false); toast(r.message ?? 'Liaison impossible') }
  }

  return (
    <>
      <Group header="Montre" footer={`FC max utilisée pour les zones cardio : ${mh.value} bpm${mh.estimated ? ' (estimation : 220 − âge)' : mh.source === 'activites' ? ' (la plus haute vue sur 6 mois)' : ''}.`}>
        {canEditMaxHr && (
          <Row><RowIcon name="heart" color="#FF453A" /><div className="flex-1"><div className="font-semibold">FC max</div><div className="text-[13px] text-muted">Laisse vide pour la déduire de tes sorties</div></div>
            <input inputMode="numeric" aria-label="FC max en battements par minute" placeholder={String(mh.value)} value={hr} onChange={(e) => setHr(e.target.value.replace(/\D/g, '').slice(0, 3))}
              onBlur={() => { if (hr === '') return; const n = Number(hr); if (n >= 120 && n <= 230) { setMaxHr(userId, n); toast('FC max enregistrée') } else toast('FC max : entre 120 et 230'); setHr('') }}
              className="bg-surface2 rounded-[10px] h-11 w-[72px] text-center outline-none font-semibold num" /></Row>
        )}
        {starter && viaStarter && state === 'liee' && (<>
          <Row><RowIcon name="check" color="#30D158" /><div className="flex-1 min-w-0"><div className="font-semibold"><span style={{ color: 'var(--ok)' }}>●</span> Garmin liée</div>
            <div className="text-[13px] text-muted">dernière réception {fmtAgo(link?.lastSyncAt)} · tes données arrivent après chaque synchro de ta montre avec Garmin Connect</div>{link?.message && <div className="text-[12.5px] mt-0.5" style={{ color: 'var(--warn)' }}>{link.message}</div>}</div></Row>
          {workoutsOpen && (link?.workouts ? (
            <Row><RowIcon name="calendar" color="var(--course)" /><div className="flex-1 min-w-0"><div className="font-semibold">Séances sur la montre</div>
              <div className="text-[13px] text-muted">Tes séances de course des 7 prochains jours arrivent dans ton calendrier Garmin, puis sur ta montre · dernier envoi {fmtAgo(ws.at)}</div>
              {ws.message && <div className="text-[12.5px] mt-0.5" style={{ color: ws.ok ? 'var(--muted)' : 'var(--warn)' }}>{ws.message}</div>}</div></Row>
          ) : (
            <Row onClick={() => void connectGarmin()}><RowIcon name="calendar" color="var(--course)" /><div className="flex-1"><div className="font-semibold">{busy ? 'Ouverture de Garmin…' : 'Envoyer mes séances sur la montre'}</div>
              <div className="text-[13px] text-muted">Sur la page Garmin, coche l'import de séances. Ta liaison, tes sorties, pas et nuits restent.</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
          ))}
          <Row>{workoutsOpen && link?.workouts && <Button small variant="tinted" color="var(--course)" disabled={ws.busy} onClick={() => void sendNow()}><Icon name="refresh" size={16} /> {ws.busy ? 'Envoi…' : 'Envoyer maintenant'}</Button>}<Button small variant="danger" onClick={() => setUnlinking('garmin')}>Délier</Button></Row>
        </>)}
        {starter && viaStarter && state === 'a_renouveler' && (
          <Row onClick={() => void connectGarmin()}><RowIcon name="alert" color="#FF9F0A" /><div className="flex-1"><div className="font-semibold" style={{ color: 'var(--warn)' }}>Relier ma montre Garmin</div><div className="text-[13px] text-muted">{link?.message ?? 'La réception est arrêtée.'} Un clic suffit.</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
        )}
        {showGarminInvite && <Row onClick={() => void connectGarmin()}><RowIcon name="refresh" color="var(--course)" /><div className="flex-1"><div className="font-semibold">{busy ? 'Ouverture de Garmin…' : 'Lier ma montre Garmin'}</div><div className="text-[13px] text-muted">Un clic sur la page Garmin : sorties, pas et sommeil arrivent tout seuls</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>}
        {google && gState === 'liee' && (<>
          <Row><RowIcon name="check" color="#30D158" /><div className="flex-1 min-w-0"><div className="font-semibold"><span style={{ color: 'var(--ok)' }}>●</span> Google Health lié</div>
            <div className="text-[13px] text-muted">Fitbit · dernière synchro {fmtAgo(gLink?.lastSyncAt)}</div>{gLink?.message && <div className="text-[12.5px] mt-0.5" style={{ color: 'var(--warn)' }}>{gLink.message}</div>}</div></Row>
          <Row><Button small variant="tinted" color="var(--course)" disabled={busy} onClick={() => void sync()}><Icon name="refresh" size={16} /> {busy ? 'Synchro…' : 'Synchroniser'}</Button><Button small variant="danger" onClick={() => setUnlinking('google')}>Délier</Button></Row>
        </>)}
        {google && gState === 'a_renouveler' && (
          <Row onClick={() => void connectGoogle()}><RowIcon name="alert" color="#FF9F0A" /><div className="flex-1"><div className="font-semibold" style={{ color: 'var(--warn)' }}>Reconnecter Google Health</div><div className="text-[13px] text-muted">{gLink?.message ?? 'La synchro est arrêtée.'} Un clic suffit.</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
        )}
        {showGoogleInvite && <Row onClick={() => void connectGoogle()}><RowIcon name="refresh" color="var(--course)" /><div className="flex-1"><div className="font-semibold">{busy ? 'Ouverture de Google…' : 'Lier mon compte Google Health'}</div><div className="text-[13px] text-muted">Fitbit ou Pixel Watch · un clic, pas, sommeil et sorties arrivent tout seuls</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>}
        <Row onClick={() => setFit(true)}><RowIcon name="share" color="var(--course)" /><div className="flex-1"><div className="font-semibold">Importer une sortie (.FIT)</div><div className="text-[13px] text-muted">Depuis Garmin Connect, sans liaison</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
      </Group>
      <FitImportSheet open={fit} onClose={() => setFit(false)} clientId={userId} onDone={() => toast('Sortie importée')} />
      <Sheet open={!!unlinking} onClose={() => setUnlinking(null)} title="Délier ma montre">
        <div className="flex flex-col gap-3">
          <p className="text-[14.5px] text-muted leading-snug">{unlinking === 'google'
            ? 'MIND retire son accès à ton compte Google Health et ne synchronise plus. Tes sorties, pas et nuits déjà importés restent.'
            : 'MIND retire ses séances de ton calendrier Garmin, prévient Garmin qu\'il n\'a plus accès à ton compte, supprime les données reçues de Garmin (détail des sorties, fréquence cardiaque, pas, sommeil, calories) et n\'en reçoit plus. Tes séances faites gardent leur distance et leur temps.'}</p>
          <Button full variant="danger" onClick={async () => {
            const google = unlinking === 'google'
            const r = google ? await unlinkGoogleHealth() : await unlinkGarminStarter()
            if (r.ok && !google) forgetGarminData(userId)
            setUnlinking(null); toast(r.ok ? 'Montre déliée' : r.message ?? 'Impossible de délier')
          }}>Délier</Button>
          <Button full variant="secondary" onClick={() => setUnlinking(null)}>Annuler</Button>
        </div>
      </Sheet>
    </>
  )
}
void fmtKm
