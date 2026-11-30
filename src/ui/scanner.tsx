// Scanner de code-barres (caméra arrière). Chargé à la demande : la bibliothèque ZXing ne pèse rien tant qu'on ne scanne pas.
// Safari iPhone n'a pas l'API BarcodeDetector : ZXing lit l'image en JavaScript (EAN-13, EAN-8, UPC). Pour qu'il y arrive :
// - caméra en haute définition (par défaut Safari donne 640×480 : les barres sont trop fines) ;
// - on ne décode que la bande centrale (le cadre), à pleine résolution, et de temps en temps l'image entière ;
// - zoom ×2 quand le téléphone le permet : les iPhone Pro ne font pas la mise au point de près, on tient le produit plus loin ;
// - lampe si disponible ; et en dernier recours, une photo prise avec l'appareil photo d'iOS (mise au point parfaite).
import { useEffect, useRef, useState } from 'react'
import { validEan } from '@/engine/nutrition'
import { Icon } from './kit'

type Decoder = (src: HTMLCanvasElement) => Promise<string | null>
const FORMATS_NATIVE = ['ean_13', 'ean_8', 'upc_a', 'upc_e']

async function makeDecoder(): Promise<Decoder> {
  const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector
  if (BD) {
    try {
      const det = new BD({ formats: FORMATS_NATIVE })
      return async (c) => (await det.detect(c))[0]?.rawValue ?? null
    } catch { /* format non pris en charge : ZXing */ }
  }
  const [{ HTMLCanvasElementLuminanceSource }, lib] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
  const { MultiFormatReader, BinaryBitmap, HybridBinarizer, DecodeHintType, BarcodeFormat } = lib
  const reader = new MultiFormatReader()
  const hints = new Map()
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E])
  hints.set(DecodeHintType.TRY_HARDER, true)
  reader.setHints(hints)
  return async (c) => {
    try { return reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(new HTMLCanvasElementLuminanceSource(c)))).getText() } catch { return null } finally { reader.reset() }
  }
}

/** Copie une zone (coordonnées source) dans un canvas, réduite à `maxW` de large au plus. */
function grab(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, maxW: number, canvas: HTMLCanvasElement, rotate = false) {
  const k = Math.min(1, maxW / sw)
  const w = Math.round(sw * k), h = Math.round(sh * k)
  canvas.width = rotate ? h : w; canvas.height = rotate ? w : h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  if (rotate) { ctx.translate(h, 0); ctx.rotate(Math.PI / 2) }
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h)
  return canvas
}

/** Lit un code-barres sur une photo (essaie l'image entière, la bande centrale, puis tournée d'un quart de tour). */
async function decodePhoto(file: File, decode: Decoder): Promise<string | null> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const W = img.naturalWidth, H = img.naturalHeight, c = document.createElement('canvas')
    const tries: [number, number, number, number, number, boolean][] = [
      [0, 0, W, H, 1600, false], [0, H * 0.3, W, H * 0.4, 2000, false], [W * 0.1, H * 0.2, W * 0.8, H * 0.6, 1600, false],
      [0, 0, W, H, 1600, true], [W * 0.3, 0, W * 0.4, H, 2000, true],
    ]
    for (const [sx, sy, sw, sh, mw, rot] of tries) {
      const r = await decode(grab(img, sx, sy, sw, sh, mw, c, rot))
      if (r && validEan(r)) return r
    }
    return null
  } finally { URL.revokeObjectURL(url) }
}

export default function Scanner({ onCode }: { onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const photo = useRef<HTMLInputElement>(null)
  const decoder = useRef<Promise<Decoder> | null>(null)
  const track = useRef<MediaStreamTrack | null>(null)
  const done = useRef(false)
  const [error, setError] = useState('')
  const [torch, setTorch] = useState<boolean | null>(null)
  const [reading, setReading] = useState(false)

  const finish = (code: string) => {
    if (done.current) return
    done.current = true
    navigator.vibrate?.(40)
    track.current?.stop()
    onCode(code)
  }

  useEffect(() => {
    let stream: MediaStream | undefined
    let timer: number | undefined
    let alive = true
    done.current = false
    decoder.current ??= makeDecoder()
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] },
        })
        if (!alive) { stream.getTracks().forEach((t) => t.stop()); return }
        const t = stream.getVideoTracks()[0]
        track.current = t
        const caps = (t.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { zoom?: { min: number; max: number }; torch?: boolean; focusMode?: string[] }
        const adv: Record<string, unknown> = {}
        if (caps.zoom && caps.zoom.max >= 1.5) adv.zoom = Math.min(2, caps.zoom.max)
        if (caps.focusMode?.includes('continuous')) adv.focusMode = 'continuous'
        if (Object.keys(adv).length) await t.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] }).catch(() => {})
        if (caps.torch) setTorch(false)
        const v = video.current!
        v.srcObject = stream
        await v.play().catch(() => {})
        const decode = await decoder.current!
        const canvas = document.createElement('canvas')
        let n = 0
        const tick = async () => {
          if (!alive || done.current) return
          const vw = v.videoWidth, vh = v.videoHeight
          if (vw && vh && v.readyState >= 2 && frame.current) {
            // Cadre affiché → coordonnées dans l'image de la caméra (la vidéo est en object-cover), avec de la marge.
            const vr = v.getBoundingClientRect(), fr = frame.current.getBoundingClientRect()
            const s = Math.max(vr.width / vw, vr.height / vh)
            const ox = (vw * s - vr.width) / 2, oy = (vh * s - vr.height) / 2
            const cx = (fr.left - vr.left + fr.width / 2 + ox) / s, cy = (fr.top - vr.top + fr.height / 2 + oy) / s
            const bw = Math.min(vw, (fr.width / s) * 1.25), bh = Math.min(vh, (fr.height / s) * 1.8)
            const full = n % 4 === 3
            const c = full ? grab(v, 0, 0, vw, vh, 1280, canvas) : grab(v, Math.max(0, cx - bw / 2), Math.max(0, cy - bh / 2), bw, bh, 1400, canvas)
            n++
            const r = await decode(c)
            if (r && validEan(r)) return finish(r)
          }
          timer = window.setTimeout(() => void tick(), 70)
        }
        void tick()
      } catch (e) {
        const name = (e as { name?: string })?.name
        setError(name === 'NotAllowedError' ? 'Accès à la caméra refusé. Autorise-le dans Réglages → Safari → Appareil photo, ou prends le code en photo.' : 'Caméra indisponible. Prends le code en photo ou tape-le à la main.')
      }
    })()
    return () => { alive = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); track.current = null }
  }, [])

  const toggleTorch = async () => {
    const on = !torch
    await track.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).then(() => setTorch(on)).catch(() => setTorch(null))
  }

  const fromPhoto = async (file?: File) => {
    if (!file) return
    setReading(true)
    try {
      const decode = await (decoder.current ??= makeDecoder())
      const r = await decodePhoto(file, decode)
      if (r) finish(r)
      else setError('Code-barres illisible sur la photo. Reprends-la bien à plat, nette, le code au centre, ou tape les chiffres.')
    } finally { setReading(false); if (photo.current) photo.current.value = '' }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative rounded-[18px] overflow-hidden bg-black aspect-[4/3]">
        <video ref={video} className="w-full h-full object-cover" muted playsInline autoPlay />
        <div ref={frame} className="absolute inset-x-6 top-1/2 -translate-y-1/2 h-28 rounded-[14px] border-2 border-white/85 pointer-events-none" style={{ boxShadow: '0 0 0 2000px rgba(0,0,0,0.35)' }}>
          <div className="absolute inset-x-3 top-1/2 h-[2px] -translate-y-1/2 bg-red-500/80 rounded-full" />
        </div>
        <div className="absolute inset-x-0 bottom-2 text-center text-white/90 text-[12.5px] font-medium px-4 pointer-events-none">Code dans le cadre, à 15–25 cm, bien éclairé</div>
        {torch !== null && (
          <button type="button" onClick={() => void toggleTorch()} aria-label={torch ? 'Éteindre la lampe' : 'Allumer la lampe'} aria-pressed={torch}
            className="absolute top-2.5 right-2.5 w-10 h-10 rounded-full flex items-center justify-center text-[18px]" style={{ background: torch ? '#FFD60A' : 'rgba(0,0,0,0.5)' }}>🔦</button>
        )}
        {error && <div className="absolute inset-0 flex items-center justify-center p-5 text-center text-white text-[14px] bg-black/75">{error}</div>}
      </div>
      <input ref={photo} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void fromPhoto(e.target.files?.[0])} />
      <button type="button" disabled={reading} onClick={() => { setError(''); photo.current?.click() }} className="flex items-center justify-center gap-1.5 h-11 rounded-[14px] bg-surface2 font-semibold text-[14.5px] disabled:opacity-50">
        <Icon name="camera" size={17} />{reading ? 'Lecture de la photo…' : 'Ça ne scanne pas ? Prendre le code en photo'}
      </button>
    </div>
  )
}
