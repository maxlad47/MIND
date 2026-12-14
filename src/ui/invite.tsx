import { useEffect, useRef, useState } from 'react'
import { BrowserQRCodeSvgWriter } from '@zxing/browser'
import { getInviteCode } from '@/lib/remote'
import { inviteLink as linkFor } from '@/engine/invite'
import { Button, Icon, Sheet, toast } from './kit'

const here = () => location.origin + location.pathname
export const inviteLink = (code: string): string => linkFor(code, here())

/** Envoie le lien par la feuille de partage du téléphone (Messages, WhatsApp…), sinon le copie. */
export async function shareInvite(code: string): Promise<void> {
  const url = inviteLink(code)
  const text = 'Rejoins-moi sur MIND : ouvre le lien et crée ton compte, le code est déjà rempli.'
  try {
    if (navigator.share) await navigator.share({ text, url })
    else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Lien copié') }
  } catch { /* partage annulé */ }
}

function Qr({ value }: { value: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const svg = new BrowserQRCodeSvgWriter().write(value, 220, 220)
    svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%')
    el.replaceChildren(svg)
  }, [value])
  return <div ref={box} className="w-[220px] h-[220px] mx-auto rounded-[22px] bg-white p-3" aria-label="QR code d'invitation" role="img" />
}

/** Inviter un ami en un geste : un QR code à scanner sur place, ou le lien à envoyer. */
export function InviteSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [code, setCode] = useState<string | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { if (open) void getInviteCode().then((r) => { setCode(r.code); setErr(r.error ?? '') }) }, [open])
  return (
    <Sheet open={open} onClose={onClose} title="Inviter un ami">
      {code ? (
        <div className="flex flex-col gap-4 pb-2">
          <p className="text-[14px] text-muted leading-snug text-center">Il scanne avec l'appareil photo, ou tu lui envoies le lien : il arrive sur « Créer un compte » avec le code déjà rempli.</p>
          <Qr value={inviteLink(code)} />
          <div className="text-center text-[13px] text-muted">Code : <span className="font-extrabold tracking-[0.12em] text-[15px] num">{code}</span></div>
          <Button full onClick={() => void shareInvite(code)}><Icon name="share" size={18} strokeWidth={2.2} /> Envoyer le lien</Button>
        </div>
      ) : <p className="text-[14px] text-muted text-center py-6">{err || 'Chargement…'}</p>}
    </Sheet>
  )
}
