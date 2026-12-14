// Bilan du mois et de l'année (page Progrès) et son image à partager.
import { useEffect, useMemo, useRef, useState } from 'react'
import { allSessions } from '@/engine/adapt'
import { buildRecap, type Recap, type RecapPeriod } from '@/engine/recap'
import { fmtKm, todayISO } from '@/engine/utils'
import { runRecordsOf, useDB } from '@/lib/store'
import { Button, Card, Chip, Icon, Segmented, Sheet, StatTile, toast } from './kit'
import { useLook } from './look'
import { drawRecap, H, W } from './shareDraw'
import { CHECKER, initialInk, INK_KEY, type Ink } from './ShareSheet'

const PERIODS: { value: RecapPeriod; label: string }[] = [{ value: 'mois', label: 'Ce mois' }, { value: 'mois-1', label: 'Mois dernier' }, { value: 'annee', label: 'Cette année' }]

export function RecapCard({ clientId }: { clientId: string }) {
  const db = useDB()
  const [period, setPeriod] = useState<RecapPeriod>('mois')
  const [sharing, setSharing] = useState(false)
  const today = todayISO()
  const recap = useMemo(() => buildRecap({
    sessions: db.programs.filter((p) => p.clientId === clientId).flatMap((p) => allSessions(p)),
    runRecords: runRecordsOf(db, clientId),
    liftRecordDates: db.records.filter((r) => r.clientId === clientId).map((r) => r.date),
    period, today,
  }), [db, clientId, period, today])
  return (
    <Card className="p-4 mt-3" data-recap>
      <div className="flex items-center justify-between gap-2">
        <div className="font-bold text-[17px]">Bilan · {recap.label}</div>
        {recap.done > 0 && <button className="tap hit w-10 h-10 rounded-full bg-surface2 flex items-center justify-center" aria-label="Partager le bilan" onClick={() => setSharing(true)}><Icon name="share" size={18} /></button>}
      </div>
      <div className="flex gap-2 mt-3 overflow-x-auto hide-scroll">
        {PERIODS.map((p) => <Chip key={p.value} active={period === p.value} onClick={() => setPeriod(p.value)}>{p.label}</Chip>)}
      </div>
      {recap.done === 0 ? <p className="text-muted text-[14px] mt-3">Aucune séance faite sur cette période.</p> : (<>
        <div className="grid grid-cols-3 gap-2.5 mt-3">
          <StatTile label="Séances" value={String(recap.done)} sub={recap.planned > recap.done ? `sur ${recap.planned}` : 'toutes faites'} />
          {recap.runKm > 0 ? <StatTile label="Course" value={fmtKm(Math.round(recap.runKm))} sub={`km · ${recap.runs} sortie${recap.runs > 1 ? 's' : ''}`} color="var(--course)" /> : <StatTile label="Course" value="—" sub="km" />}
          {recap.sets > 0 ? <StatTile label="Muscu" value={String(recap.sets)} sub={`séries · ${recap.strength} séance${recap.strength > 1 ? 's' : ''}`} color="var(--muscu)" /> : <StatTile label="Muscu" value="—" sub="séries" />}
        </div>
        <div className="text-[13.5px] text-muted mt-3 leading-snug">
          {recap.weeks > 1 && <>Actif {recap.activeWeeks} semaine{recap.activeWeeks > 1 ? 's' : ''} sur {recap.weeks}. </>}
          {recap.longestKm > 0 && <>Plus longue sortie : {fmtKm(recap.longestKm)} km. </>}
          {recap.records.length > 0 && <span style={{ color: 'var(--warn)' }} className="font-semibold">{recap.records.join(' · ')}</span>}
        </div>
      </>)}
      <RecapShareSheet open={sharing} onClose={() => setSharing(false)} recap={recap} />
    </Card>
  )
}

/** Image 1080 × 1920 du bilan, comme le partage d'une sortie : la photo reste sur le téléphone. */
function RecapShareSheet({ open, onClose, recap }: { open: boolean; onClose: () => void; recap: Recap }) {
  const look = useLook()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [photo, setPhoto] = useState<HTMLImageElement | undefined>()
  const [ink, setInkState] = useState<Ink>(initialInk)
  const setInk = (v: Ink) => { setInkState(v); try { localStorage.setItem(INK_KEY, v) } catch { /* ok */ } }
  useEffect(() => {
    if (!open) return
    let live = true
    const paint = () => { const c = canvas.current?.getContext('2d'); if (live && c) drawRecap(c, recap, { look, lightText: ink === 'blanc', font: getComputedStyle(document.body).fontFamily }, photo) }
    paint()
    void document.fonts?.ready.then(paint)
    return () => { live = false }
  }, [open, recap, look, ink, photo])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.src) }, [photo])
  const pickPhoto = (f: File | undefined) => {
    if (!f) return
    const url = URL.createObjectURL(f)
    const img = new Image()
    img.onload = () => setPhoto(img)
    img.onerror = () => { URL.revokeObjectURL(url); toast("Cette photo n'a pas pu être ouverte.") }
    img.src = url
  }
  const blob = () => new Promise<Blob | null>((res) => canvas.current ? canvas.current.toBlob(res, 'image/png') : res(null))
  const download = (b: Blob) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(b); a.download = 'mind-bilan.png'
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  }
  const share = async () => {
    const b = await blob()
    if (!b) { toast("L'image n'a pas pu être créée."); return }
    const file = new File([b], 'mind-bilan.png', { type: 'image/png' })
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }) } catch (e) { if ((e as Error).name !== 'AbortError') download(b) }
    } else download(b)
  }
  return (
    <Sheet open={open} onClose={onClose} title="Partager mon bilan" tall>
      <div className="flex flex-col gap-3 pb-1">
        <div className="mx-auto rounded-[16px] overflow-hidden" style={{ height: 'min(52vh, 520px)', aspectRatio: '9 / 16', background: photo ? '#000' : CHECKER }}>
          <canvas ref={canvas} width={W} height={H} className="w-full h-full block" aria-label="Aperçu du bilan" />
        </div>
        <Segmented<Ink> value={ink} onChange={setInk} options={[{ value: 'blanc', label: 'Texte blanc' }, { value: 'noir', label: 'Texte noir' }]} />
        <label className="tap btn hit h-11 rounded-full font-semibold inline-flex items-center justify-center gap-2 relative overflow-hidden text-[15px]" style={{ background: 'var(--surface2)', color: 'var(--text)' }}>
          <Icon name="plus" size={17} strokeWidth={2.4} /> {photo ? 'Changer de photo' : 'Ajouter ma photo'}
          <input type="file" accept="image/*" className="absolute inset-0 opacity-0 cursor-pointer" onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = '' }} aria-label="Choisir une photo" />
        </label>
        <Button full onClick={() => void share()}><Icon name="share" size={18} strokeWidth={2.2} /> Partager</Button>
      </div>
    </Sheet>
  )
}
