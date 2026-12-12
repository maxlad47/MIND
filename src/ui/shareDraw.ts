// Dessin des filtres de partage sur un canvas 1080 × 1920 (story), aux couleurs du thème de l'athlète.
// Le même dessin sert à l'aperçu et à l'image partagée. Rien d'important dans les 250 px du haut
// ni les 340 px du bas (zones des boutons d'Instagram et TikTok).

import { fastestRow, type FilterId, type ShareData } from '@/engine/share'
import { fmtKm, fmtPace, fmtTime } from '@/engine/utils'
import type { Look } from './look'

export const W = 1080
export const H = 1920

type Ctx = CanvasRenderingContext2D
type Align = 'start' | 'middle' | 'end'

interface Pal { main: string; lab: string; acc: string; thin: string }
/** `light` : texte clair (app en mode sombre) ; `dark` : texte foncé (app en mode clair). */
const PAL: Record<Look, { light: Pal; dark: Pal }> = {
  t1: { light: { main: '#FDFDFD', lab: '#D5D8DE', acc: '#FF4C2B', thin: '#FDFDFD' }, dark: { main: '#080F1B', lab: '#3B414B', acc: '#C8361A', thin: '#080F1B' } },
  t2: { light: { main: '#FCFFFF', lab: '#8FD6F2', acc: '#FF4FAE', thin: '#FCFFFF' }, dark: { main: '#0B2430', lab: '#0583B0', acc: '#D83995', thin: '#0583B0' } },
}
/** Éditorial : chiffres et titres en Didone (`disp`), libellés en capitales espacées sans-serif, angles droits (`sq`),
 *  filet, pavé orange et code-barres à la place de la traînée. Kinetic : 800 serré, libellés en minuscules, traînée rose. */
const DIDONE = '"Didot", "Bodoni 72", "Bodoni Moda", "Bodoni MT", serif'
const TYPE: Record<Look, { w: number; it: boolean; ls: number; up: boolean; lw: number; lls: number; uw: number; disp: string | null; sq: boolean }> = {
  t1: { w: 700, it: false, ls: -0.025, up: true, lw: 600, lls: 0.18, uw: 400, disp: DIDONE, sq: true },
  t2: { w: 800, it: false, ls: -0.045, up: false, lw: 600, lls: 0, uw: 700, disp: null, sq: false },
}

export interface Style { look: Look; lightText: boolean; font: string }
interface S extends Pal { t: (typeof TYPE)[Look]; font: string; lightText: boolean }

/** Morceau de texte : `[texte, taille, graisse?, couleur?]`. */
type Part = [string, number, number?, string?]
/** `sans` : police de l'interface même quand le thème a une police de titre (libellés, petites lignes). */
interface TextOpts { a?: Align; w?: number; it?: boolean; ls?: number; f?: string; sans?: boolean }

function setLs(c: Ctx, px: number) {
  const x = c as Ctx & { letterSpacing?: string }
  if ('letterSpacing' in x) x.letterSpacing = `${px.toFixed(1)}px`
}

/** Écrit une suite de morceaux sur une ligne (ex. « 18,2 » en grand puis « km » plus petit), alignée sur x. */
function text(c: Ctx, s: S, x: number, y: number, parts: Part[], o: TextOpts = {}): number {
  const it = o.it ?? s.t.it, ls = o.ls ?? s.t.ls
  const fontOf = (z: number, w: number) => `${it ? 'italic ' : ''}${w} ${z}px ${o.sans ? s.font : dispFont(s)}`
  const widths = parts.map(([str, z, w]) => { c.font = fontOf(z, w ?? o.w ?? s.t.w); setLs(c, ls * z); return c.measureText(str).width })
  const total = widths.reduce((a, b) => a + b, 0)
  let cx = o.a === 'middle' ? x - total / 2 : o.a === 'end' ? x - total : x
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  parts.forEach(([str, z, w, col], i) => {
    c.font = fontOf(z, w ?? o.w ?? s.t.w); setLs(c, ls * z)
    c.fillStyle = col ?? o.f ?? s.main
    c.fillText(str, cx, y)
    cx += widths[i]
  })
  setLs(c, 0)
  return total
}
const num = (c: Ctx, s: S, x: number, y: number, v: string, z: number, a: Align = 'start', unit?: [string, number]) =>
  text(c, s, x, y, unit ? [[v, z], [unit[0], unit[1], s.t.uw]] : [[v, z]], { a })
const lab = (c: Ctx, s: S, x: number, y: number, str: string, a: Align = 'start', z = 32, f?: string) =>
  text(c, s, x, y, [[s.t.up ? str.toUpperCase() : str, z]], { a, f: f ?? s.lab, w: s.t.lw, ls: s.t.lls, it: false, sans: true })
const small = (c: Ctx, s: S, x: number, y: number, parts: Part[], z: number, a: Align = 'start') =>
  text(c, s, x, y, parts.map(([str, , w, col]) => [str, z, w ?? 700, col ?? s.lab] as Part), { a, ls: 0, it: false, sans: true })
const dispFont = (s: S) => s.t.disp ?? s.font

/** Le mot MIND et son petit trait dans la couleur d'accent, comme le logo. */
function mark(c: Ctx, s: S, x: number, y: number, z: number, a: Align = 'start') {
  const w = text(c, s, x, y, [['MIND', z]], { a, w: s.t.disp ? 700 : 900, ls: -0.02 })
  const x0 = a === 'middle' ? x - w / 2 : a === 'end' ? x - w : x
  if (s.t.sq) box(c, s, x0, y + z * 0.16, w, z * 0.04, s.acc)
  else roundRect(c, x0 + w * 0.3, y + z * 0.17, w * 0.4, z * 0.09, s.acc)
}

/** Rectangle aux angles du thème : droits en Éditorial, en pilule sinon. */
function box(c: Ctx, s: S, x: number, y: number, w: number, h: number, fill: string, alpha = 1) {
  if (!s.t.sq) return roundRect(c, x, y, w, h, fill, alpha)
  c.save(); c.globalAlpha = alpha; c.fillStyle = fill; c.fillRect(x, y, w, h); c.restore()
}

/** Petit code-barres décoratif (motif fixe), à la façon d'une étiquette « édition limitée ». */
function barcode(c: Ctx, s: S, x: number, y: number, w: number, h: number) {
  const pat = [3, 1, 1, 2, 1, 1, 3, 2, 1, 3, 1, 1, 2, 1, 2, 3, 1, 1, 1, 2, 3, 1, 2, 1, 1, 3, 1, 2]
  const u = w / pat.reduce((a, b) => a + b, 0)
  let cx = x
  pat.forEach((n, i) => { if (i % 2 === 0) box(c, s, cx, y, n * u, h, s.main); cx += n * u })
}

function roundRect(c: Ctx, x: number, y: number, w: number, h: number, fill: string | CanvasGradient, alpha = 1) {
  const r = Math.min(h / 2, w / 2)
  c.save(); c.globalAlpha = alpha; c.fillStyle = fill
  c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); c.restore()
}

/** La traînée du thème (rose Kinetic) : remplace le tracé GPS. En Éditorial : filet fin, pavé orange et code-barres. */
function streak(c: Ctx, s: S, x0: number, x1: number, y: number, h = 16) {
  if (s.t.sq) {
    const bw = Math.min(170, (x1 - x0) * 0.36)
    box(c, s, x0, y - 1.5, x1 - x0 - bw - 24, 3, s.main, 0.8)
    box(c, s, x0, y - 5, 72, 10, s.acc)
    barcode(c, s, x1 - bw, y - 26, bw, 52)
    return
  }
  const lens = (a: number, b: number, yy: number, hh: number, col: string, alpha: number) => {
    const g = c.createLinearGradient(a, 0, b, 0)
    g.addColorStop(0, hexA(col, 0)); g.addColorStop(0.35, col); g.addColorStop(0.72, col); g.addColorStop(1, hexA(col, 0))
    const m = (a + b) / 2
    c.save(); c.globalAlpha = alpha; c.fillStyle = g
    c.beginPath(); c.moveTo(a, yy); c.quadraticCurveTo(m, yy - hh, b, yy); c.quadraticCurveTo(m, yy + hh, a, yy); c.fill(); c.restore()
  }
  const w = x1 - x0
  lens(x0, x1, y, h, s.acc, 1)
  lens(x0 + w * 0.22, x1 - w * 0.12, y + 34, 4, s.thin, 0.85)
}
function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}
function rule(c: Ctx, s: S, y: number) {
  box(c, s, 90, y, 900, 3, s.main, s.t.sq ? 0.85 : 0.45)
  box(c, s, 90, y - 2, 140, 7, s.acc)
}

const kmUnit: [string, number] = [' km', 56]

// ------------------------------------------------------------------ les 6 filtres

function pile(c: Ctx, s: S, d: ShareData) {
  lab(c, s, 540, 700, 'Distance', 'middle'); num(c, s, 540, 800, fmtKm(d.km), 96, 'middle', kmUnit)
  lab(c, s, 540, 890, 'Allure', 'middle'); num(c, s, 540, 990, fmtPace(d.paceSec), 96, 'middle', [' /km', 56])
  lab(c, s, 540, 1080, 'Temps', 'middle'); num(c, s, 540, 1180, fmtTime(d.seconds), 96, 'middle')
  streak(c, s, 300, 780, 1290)
  mark(c, s, 540, 1450, 64, 'middle')
}

function bandeau(c: Ctx, s: S, d: ShareData) {
  mark(c, s, 990, 1362, 40, 'end')
  rule(c, s, 1398)
  const cols: [number, string, string, string][] = [[90, 'Distance', fmtKm(d.km), ' km'], [400, 'Allure', fmtPace(d.paceSec), ' /km'], [700, 'Temps', fmtTime(d.seconds), '']]
  for (const [x, l, v, u] of cols) { lab(c, s, x, 1462, l, 'start', 26); num(c, s, x, 1535, v, 62, 'start', u ? [u, 36] : undefined) }
}

function cycle(c: Ctx, s: S, d: ShareData) {
  const cy = d.cycle!
  lab(c, s, 90, 340, d.kind); num(c, s, 90, 455, fmtKm(d.km), 112, 'start', [' km', 64])
  mark(c, s, 990, 330, 48, 'end')
  lab(c, s, 90, 1418, `Semaine ${cy.week}/${cy.weeks}`)
  lab(c, s, 990, 1418, cy.daysLeft === 0 ? `${cy.race} · jour J` : `${cy.race} J-${cy.daysLeft}`, 'end', 32, s.acc)
  const n = cy.weeks, gap = n > 20 ? 6 : 10, sw = (900 - gap * (n - 1)) / n
  for (let i = 0; i < n; i++) {
    const cur = i === cy.week - 1
    box(c, s, 90 + i * (sw + gap), cur ? 1442 : 1446, sw, cur ? 20 : 12, i < cy.week ? s.acc : s.main, i < cy.week ? 1 : 0.38)
  }
  lab(c, s, 90, 1515, cy.phase, 'start', 26)
}

function record(c: Ctx, s: S, d: ShareData) {
  const r = d.record!
  lab(c, s, 540, 760, r.label, 'middle')
  // le chrono en grand, réduit s'il est long (marathon)
  const t = fmtTime(r.seconds)
  let z = 200
  c.font = `${s.t.it ? 'italic ' : ''}${s.t.w} ${z}px ${dispFont(s)}`; setLs(c, s.t.ls * z)
  const w = c.measureText(t).width; setLs(c, 0)
  if (w > 900) z = Math.floor((z * 900) / w)
  num(c, s, 540, 940, t, z, 'middle')
  if (r.prev) {
    const pw = text(c, s, 520, 1022, [[fmtTime(r.prev), 48, 700, s.lab]], { a: 'end', ls: 0 })
    box(c, s, 520 - pw - 4, 1004, pw + 8, 5, s.lab)
    text(c, s, 560, 1022, [[`−${fmtTime(r.prev - r.seconds)}`, 48, 800, s.acc]], { ls: 0 })
  } else {
    text(c, s, 540, 1022, [['Premier chrono sur la distance', 40, 700, s.acc]], { a: 'middle', ls: 0 })
  }
  streak(c, s, 330, 750, 1110)
  mark(c, s, 540, 1500, 56, 'middle')
}

function colonne(c: Ctx, s: S, d: ShareData) {
  lab(c, s, 90, 330, d.step === 5 ? `${d.kind} · par 5 km` : d.kind)
  mark(c, s, 990, 330, 48, 'end')
  num(c, s, 90, 445, fmtKm(d.km), 112, 'start', [' km', 64])
  small(c, s, 90, 508, [[`${fmtTime(d.seconds)} · ${fmtPace(d.paceSec)} /km${d.elevation ? ` · D+ ${Math.round(d.elevation)} m` : ''}`, 0]], 36)
  const rows = d.rows, best = fastestRow(rows)
  const full = rows.filter((r) => !r.partial).map((r) => r.paceSec)
  const lo = Math.min(...full), hi = Math.max(...full)
  const k = Math.min(14, 330 / Math.max(1, hi - lo + 2))
  const pitch = Math.min(48, 940 / Math.max(1, rows.length - 1))
  rows.forEach((r, i) => {
    const y = 600 + i * pitch, hot = i === best, col = hot ? s.acc : s.main
    text(c, s, 140, y, [[r.label, 28, 700, s.lab]], { a: 'end', ls: 0, it: false, sans: true })
    text(c, s, 165, y, [[fmtPace(r.paceSec), 34, 800, col]], { ls: 0 })
    box(c, s, 290, y - 19, Math.max(30, 60 + (hi + 2 - r.paceSec) * k), 12, col, hot ? 1 : 0.55)
  })
}

function tableau(c: Ctx, s: S, d: ShareData) {
  const cols: [number, string, string, string][] = [[90, 'Distance', fmtKm(d.km), ' km'], [400, 'Temps', fmtTime(d.seconds), ''], [710, 'Allure moy.', fmtPace(d.paceSec), ' /km']]
  for (const [x, l, v, u] of cols) { lab(c, s, x, 905, l, 'start', 26); num(c, s, x, 975, v, 64, 'start', u ? [u, 36] : undefined) }
  rule(c, s, 1018)
  const rows = d.rows, best = fastestRow(rows)
  const per = Math.ceil(rows.length / 3), pitch = per > 6 ? 60 : 68
  rows.forEach((r, i) => {
    const x = [90, 400, 710][Math.floor(i / per)], y = 1100 + (i % per) * pitch
    text(c, s, x, y, [[r.label, 28, 700, s.lab]], { ls: 0, it: false, sans: true })
    text(c, s, x + 74, y, [[fmtPace(r.paceSec), 46, 800, i === best ? s.acc : s.main]], { ls: -0.01 })
  })
  if (d.step === 5) small(c, s, 90, 1535, [['allure par tranche de 5 km', 0]], 26)
  mark(c, s, 990, 1535, 48, 'end')
}

const DRAW: Record<FilterId, (c: Ctx, s: S, d: ShareData) => void> = { pile, bandeau, colonne, tableau, cycle, record }

/** Dessine la photo (en plein cadre, recadrée) puis le filtre. Sans photo, le fond reste transparent. */
export function drawShare(c: Ctx, id: FilterId, d: ShareData, st: Style, photo?: CanvasImageSource & { width: number; height: number }) {
  c.clearRect(0, 0, W, H)
  if (photo) {
    const sc = Math.max(W / photo.width, H / photo.height)
    const pw = photo.width * sc, ph = photo.height * sc
    c.drawImage(photo, (W - pw) / 2, (H - ph) / 2, pw, ph)
  }
  const s: S = { ...PAL[st.look][st.lightText ? 'light' : 'dark'], t: TYPE[st.look], font: st.font, lightText: st.lightText }
  c.save()
  if (st.lightText) { c.shadowColor = 'rgba(0,0,0,.38)'; c.shadowBlur = 14; c.shadowOffsetY = 3 }
  DRAW[id](c, s, d)
  c.restore()
}
