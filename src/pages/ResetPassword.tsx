// Nouveau mot de passe : écran ouvert par le lien « Mot de passe oublié » reçu par mail.
// Sur iPhone, le lien s'ouvre dans Safari (l'app de l'écran d'accueil a son propre stockage) : une fois le mot de passe changé,
// on le dit clairement, pour que la personne retourne dans l'app et s'y connecte.
import { useState } from 'react'
import { updatePassword } from '@/lib/auth'
import { finishRecovery, MIN_PASSWORD } from '@/lib/remote'
import { Button, Field, Icon, inputCls } from '@/ui/kit'
import { Logo } from '@/ui/motion'

export default function ResetPassword() {
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)

  const submit = async () => {
    if (busy) return
    setErr('')
    if (pw !== pw2) { setErr('Les deux mots de passe ne sont pas identiques.'); return }
    setBusy(true)
    try {
      const r = await updatePassword(pw)
      if (r.ok) setDone(true); else setErr(r.error ?? 'Une erreur est survenue.')
    } finally { setBusy(false) }
  }

  return (
    <div className="flex flex-col justify-center max-w-md mx-auto px-5 gap-5" style={{ minHeight: '100dvh', paddingTop: 'calc(env(safe-area-inset-top) + 8px)', paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}>
      <div className="flex flex-col items-center text-center">
        <Logo size={60} />
        <div className="t-title1 font-extrabold mt-4">{done ? 'Mot de passe changé' : 'Nouveau mot de passe'}</div>
      </div>
      {done ? (
        <div className="flex flex-col gap-3 bg-surface rounded-[22px] p-4">
          <p className="text-[15px] leading-snug flex gap-2"><span className="text-ok shrink-0"><Icon name="check" size={20} /></span>C'est enregistré.</p>
          {!standalone && <p className="text-[14px] text-muted leading-snug">Si tu utilises MIND depuis l'écran d'accueil de ton iPhone, ouvre l'app et connecte-toi avec ce nouveau mot de passe.</p>}
          <Button full onClick={finishRecovery}>Continuer ici</Button>
        </div>
      ) : (
        <form className="flex flex-col gap-2.5 bg-surface rounded-[22px] p-3.5" onSubmit={(e) => { e.preventDefault(); void submit() }}>
          <Field><input className={`${inputCls} !bg-surface2`} placeholder={`Nouveau mot de passe (${MIN_PASSWORD} caractères minimum)`} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></Field>
          <Field><input className={`${inputCls} !bg-surface2`} placeholder="Confirme le mot de passe" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></Field>
          {err && <p className="text-bad text-[14px] px-1 flex items-center gap-1.5" role="alert"><Icon name="alert" size={16} /> {err}</p>}
          <Button full type="submit" disabled={busy}>{busy ? 'Un instant…' : 'Enregistrer'}</Button>
        </form>
      )}
    </div>
  )
}
