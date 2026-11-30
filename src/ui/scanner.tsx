// Scanner de code-barres (caméra arrière). Chargé à la demande : la bibliothèque ZXing ne pèse rien tant qu'on ne scanne pas.
// Safari iPhone n'a pas l'API BarcodeDetector : ZXing lit l'image de la caméra en JavaScript (EAN-13, EAN-8, UPC).
import { useEffect, useRef, useState } from 'react'

export default function Scanner({ onCode }: { onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let stop: (() => void) | undefined
    let done = false
    void (async () => {
      try {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
        const hints = new Map()
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E])
        const reader = new BrowserMultiFormatReader(hints)
        const controls = await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video.current!, (res) => {
          if (res && !done) { done = true; navigator.vibrate?.(40); controls.stop(); onCode(res.getText()) }
        })
        stop = () => controls.stop()
        if (done) controls.stop()
      } catch (e) {
        const name = (e as { name?: string })?.name
        setError(name === 'NotAllowedError' ? 'Accès à la caméra refusé. Autorise-le dans Réglages → Safari → Appareil photo, ou tape le code à la main.' : 'Caméra indisponible. Tape le code à la main.')
      }
    })()
    return () => { done = true; stop?.() }
  }, [])
  return (
    <div className="relative rounded-[18px] overflow-hidden bg-black aspect-[4/3]">
      <video ref={video} className="w-full h-full object-cover" muted playsInline autoPlay />
      <div className="absolute inset-x-8 top-1/2 -translate-y-1/2 h-24 rounded-[14px] border-2 border-white/80 pointer-events-none" />
      {error && <div className="absolute inset-0 flex items-center justify-center p-5 text-center text-white text-[14px] bg-black/70">{error}</div>}
    </div>
  )
}
