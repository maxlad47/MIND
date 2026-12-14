import { useEffect, useMemo, useRef, useState } from 'react'
import { availableFilters, buildShareData, FILTERS, type FilterId } from '@/engine/share'
import type { ImportedRun, Program, Session } from '@/engine/types'
import { runRecordsOf, useDB } from '@/lib/store'
import { Button, Chip, Icon, Segmented, Sheet, toast } from './kit'
import { useLook } from './look'
import { drawShare, H, W } from './shareDraw'

/** Mode d'affichage de l'app : texte clair sur les filtres si l'app est en sombre, foncé si elle est en clair. */
function appIsDark(): boolean {
  const t = document.documentElement.dataset.theme
  if (t) return t === 'dark'
  return !window.matchMedia('(prefers-color-scheme: light)').matches
}

export type Ink = 'blanc' | 'noir'
export const INK_KEY = 'mind.share.ink'
/** Couleur du texte des filtres : le dernier choix de l'athlète sur cet appareil, sinon selon le mode de l'app. */
export function initialInk(): Ink {
  try { const v = localStorage.getItem(INK_KEY); if (v === 'blanc' || v === 'noir') return v } catch { /* ok */ }
  return appIsDark() ? 'blanc' : 'noir'
}

export const CHECKER = 'repeating-conic-gradient(#8E8E93 0 25%, #AEAEB2 0 50%) 0 0 / 20px 20px'

/**
 * Partager une sortie : on choisit un filtre, on ajoute (ou pas) une photo, on partage l'image 1080 × 1920.
 * La photo reste sur le téléphone : tout est dessiné sur place, rien n'est envoyé au serveur.
 */
export function ShareSheet({ open, onClose, program, session, run, kind }: { open: boolean; onClose: () => void; program: Program; session: Session; run?: ImportedRun; kind: string }) {
  const db = useDB()
  const look = useLook()
  const data = useMemo(() => {
    if (!open) return undefined
    const km = run?.km ?? session.runLog?.km, seconds = run?.seconds ?? session.runLog?.seconds
    if (!km || !seconds) return undefined
    return buildShareData({ km, seconds, elevation: run?.elevationGain, splits: run?.splits, kind, session, program, records: runRecordsOf(db, program.clientId), runId: run?.id })
  }, [open, run, session, program, kind, db])
  const avail = useMemo(() => (data ? availableFilters(data) : []), [data])
  const [filter, setFilter] = useState<FilterId>('pile')
  const [photo, setPhoto] = useState<HTMLImageElement | undefined>()
  const [busy, setBusy] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ink, setInkState] = useState<Ink>(initialInk)
  const setInk = (v: Ink) => { setInkState(v); try { localStorage.setItem(INK_KEY, v) } catch { /* ok */ } }
  const lightText = ink === 'blanc'

  useEffect(() => { if (avail.length && !avail.includes(filter)) setFilter(avail[0]) }, [avail, filter])

  useEffect(() => {
    if (!open || !data) return
    let live = true
    const paint = () => {
      const cv = canvas.current, c = cv?.getContext('2d')
      if (!live || !cv || !c) return
      drawShare(c, filter, data, { look, lightText, font: getComputedStyle(document.body).fontFamily }, photo)
    }
    paint()
    // la police système peut arriver après le premier dessin
    void document.fonts?.ready.then(paint)
    return () => { live = false }
  }, [open, data, filter, photo, look, lightText])

  const pickPhoto = (f: File | undefined) => {
    if (!f) return
    const url = URL.createObjectURL(f)
    const img = new Image()
    img.onload = () => setPhoto(img)
    img.onerror = () => { URL.revokeObjectURL(url); toast("Cette photo n'a pas pu être ouverte.") }
    img.src = url
  }
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.src) }, [photo])

  const blob = () => new Promise<Blob | null>((res) => canvas.current ? canvas.current.toBlob(res, 'image/png') : res(null))
  const download = (b: Blob) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(b); a.download = 'mind-sortie.png'
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  }
  const share = async () => {
    setBusy(true)
    try {
      const b = await blob()
      if (!b) { toast("L'image n'a pas pu être créée."); return }
      const file = new File([b], 'mind-sortie.png', { type: 'image/png' })
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file] }) } catch (e) { if ((e as Error).name !== 'AbortError') download(b) }
      } else download(b)
    } finally { setBusy(false) }
  }
  const save = async () => { const b = await blob(); if (b) download(b) }

  return (
    <Sheet open={open} onClose={onClose} title="Partager ma sortie" tall>
      {data ? (
        <div className="flex flex-col gap-3 pb-1">
          <div className="mx-auto rounded-[16px] overflow-hidden relative" style={{ height: 'min(52vh, 520px)', aspectRatio: '9 / 16', background: photo ? '#000' : CHECKER }}>
            <canvas ref={canvas} width={W} height={H} className="w-full h-full block" aria-label={`Aperçu du filtre ${FILTERS.find((f) => f.id === filter)?.label}`} />
          </div>
          <div className="flex gap-2 overflow-x-auto -mx-5 px-5 pb-1" role="radiogroup" aria-label="Filtre">
            {avail.map((id) => (
              <Chip key={id} active={id === filter} color="var(--course)" onClick={() => setFilter(id)}>{FILTERS.find((f) => f.id === id)!.label}</Chip>
            ))}
          </div>
          <Segmented<Ink> value={ink} onChange={setInk} options={[{ value: 'blanc', label: 'Texte blanc' }, { value: 'noir', label: 'Texte noir' }]} />
          <div className="flex gap-2">
            <label className="tap btn hit flex-1 h-11 rounded-full font-semibold inline-flex items-center justify-center gap-2 relative overflow-hidden text-[15px]" style={{ background: 'var(--surface2)', color: 'var(--text)' }}>
              <Icon name="plus" size={17} strokeWidth={2.4} /> {photo ? 'Changer de photo' : 'Ajouter ma photo'}
              <input type="file" accept="image/*" className="absolute inset-0 opacity-0 cursor-pointer" onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = '' }} aria-label="Choisir une photo" />
            </label>
            {photo && <button className="tap hit h-11 px-4 rounded-full font-semibold text-[15px]" style={{ background: 'var(--surface2)', color: 'var(--muted)' }} onClick={() => setPhoto(undefined)}>Sans photo</button>}
          </div>
          {!photo && <p className="text-[13.5px] text-muted leading-snug px-1">Sans photo, l'image est transparente : pose-la sur ta propre photo dans Instagram.</p>}
          <Button full color="var(--course)" onClick={() => void share()} disabled={busy}><Icon name="share" size={18} strokeWidth={2.2} /> Partager</Button>
          <button className="tap text-center text-[14.5px] text-muted font-semibold min-h-[44px]" onClick={() => void save()}>Enregistrer l'image</button>
        </div>
      ) : <p className="text-muted">Cette sortie n'a pas de distance ni de temps à partager.</p>}
    </Sheet>
  )
}
