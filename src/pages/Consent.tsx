// Accord RGPD, demandé une fois à chaque compte client avant d'utiliser MIND (et de nouveau si CONSENT_VERSION augmente).
// Poids, blessures, sommeil, fréquence cardiaque sont des données de santé : leur traitement exige un accord explicite (art. 9 RGPD).
import { useEffect, useState } from 'react'
import { deleteMyAccountLocal, giveConsent, type Profile } from '@/lib/store'
import { deleteMyAccountRemote, fetchControllerName } from '@/lib/remote'
import { signOut } from '@/lib/auth'
import { REMOTE } from '@/lib/supabase'
import { Button, Icon, Sheet, toast } from '@/ui/kit'

export const legalUrl = (page: 'confidentialite' | 'conditions') => `${import.meta.env.BASE_URL}${page}.html`

// Le nom légal du responsable vient du serveur (supabase/responsable.sql), seulement pour un compte connecté :
// il n'apparaît ni dans le code (dépôt public) ni sur les pages publiques.
let controllerCache: string | null = null
export function useControllerName(): string | null {
  const [name, setName] = useState(controllerCache)
  useEffect(() => {
    if (!REMOTE || controllerCache) return
    let live = true
    void fetchControllerName().then((n) => { if (n) controllerCache = n; if (live) setName(n) })
    return () => { live = false }
  }, [])
  return name
}
export const controllerLabel = (name: string | null) => `${name ?? 'Max'}, développeur de MIND, à titre personnel (pas de société)`

export default function Consent({ me }: { me: Profile }) {
  const [ok, setOk] = useState(false)
  const [refusing, setRefusing] = useState(false)
  const [busy, setBusy] = useState(false)
  const controller = useControllerName()

  const onDelete = async () => {
    setBusy(true)
    const r = REMOTE ? await deleteMyAccountRemote() : { ok: deleteMyAccountLocal(), error: 'Suppression impossible.' }
    setBusy(false)
    if (!r.ok) { toast(r.error ?? 'Suppression impossible.'); return }
    toast('Compte supprimé')
  }

  return (
    <div className="min-h-[100dvh] bg-bg">
      <div className="max-w-xl mx-auto px-4 pt-[max(48px,env(safe-area-inset-top))] pb-10 flex flex-col gap-4">
        <div className="text-[13px] font-extrabold tracking-[.14em]" style={{ color: 'var(--accent)' }}>MIND</div>
        <h1 className="text-[28px] font-bold leading-tight">Tes données, avant de commencer</h1>
        <p className="text-[15px] text-muted leading-snug">Bonjour {me.firstName || 'à toi'}. MIND a besoin de ton accord pour fonctionner. En bref :</p>

        <ul className="flex flex-col gap-2.5 text-[14.5px] leading-snug">
          <li className="bg-surface rounded-2xl p-3.5"><b>Ce que MIND garde :</b> ton profil et ton formulaire (âge, poids, taille, blessures), tes séances, et si tu les actives ton poids, ta diète et les données de ta montre (sorties, fréquence cardiaque, pas, sommeil). Certaines sont des <b>données de santé</b>.</li>
          <li className="bg-surface rounded-2xl p-3.5"><b>Pourquoi :</b> construire et suivre ton programme, et te montrer ta progression. Jamais de publicité, jamais de vente.</li>
          <li className="bg-surface rounded-2xl p-3.5"><b>Qui les voit :</b> toi, et l'administrateur de MIND (son développeur) pour faire marcher l'app et t'aider. Personne d'autre.</li>
          <li className="bg-surface rounded-2xl p-3.5"><b>Responsable de tes données :</b> {controllerLabel(controller)}.</li>
          <li className="bg-surface rounded-2xl p-3.5"><b>Où :</b> chez Supabase, en Irlande (Union européenne). Seule exception, temporaire : la liaison Garmin par clé personnelle passe par un serveur aux États-Unis. Les données de montre ne vont jamais à une IA.</li>
          <li className="bg-surface rounded-2xl p-3.5"><b>Tes droits :</b> exporter ou supprimer tout, à tout moment, dans Profil → Mes données. Supprimer ton compte retire ton accord.</li>
        </ul>

        <p className="text-[14px] text-muted">
          Tout le détail : <a className="underline" style={{ color: 'var(--accent)' }} href={legalUrl('confidentialite')} target="_blank" rel="noreferrer">politique de confidentialité</a> et{' '}
          <a className="underline" style={{ color: 'var(--accent)' }} href={legalUrl('conditions')} target="_blank" rel="noreferrer">conditions d'utilisation</a>.
        </p>

        <button type="button" role="checkbox" aria-checked={ok} onClick={() => setOk(!ok)} className="flex items-start gap-3 text-left bg-surface rounded-2xl p-3.5 hit">
          <span className="w-6 h-6 rounded-[7px] shrink-0 flex items-center justify-center mt-0.5" style={{ background: ok ? 'var(--accent)' : 'transparent', border: ok ? 'none' : '2px solid var(--faint)', color: 'var(--on-accent)' }}>
            {ok && <Icon name="check" size={16} strokeWidth={3} />}
          </span>
          <span className="text-[14.5px] leading-snug">J'accepte que MIND traite mes données, y compris mes données de santé, pour mon entraînement, comme décrit dans la politique de confidentialité.</span>
        </button>

        <Button full disabled={!ok} onClick={() => giveConsent(me.id)}>Continuer</Button>
        <Button full variant="secondary" onClick={() => setRefusing(true)}>Je refuse</Button>
      </div>

      <Sheet open={refusing} onClose={() => { if (!busy) setRefusing(false) }} title="Sans accord, MIND ne peut pas fonctionner">
        <div className="flex flex-col gap-3">
          <p className="text-[14.5px] text-muted leading-snug">Tu peux te déconnecter et y réfléchir, ou supprimer ton compte : tout ce que MIND a déjà sur toi est alors effacé définitivement.</p>
          <Button full variant="secondary" disabled={busy} onClick={() => void signOut()}>Me déconnecter</Button>
          <Button full variant="danger" disabled={busy} onClick={() => void onDelete()}>{busy ? 'Suppression…' : 'Supprimer mon compte'}</Button>
        </div>
      </Sheet>
    </div>
  )
}
