// Séance de course en étapes : éditeur (étapes colorées, cadres de répétition, menu ⋯, étape ouverte sur place),
// frise de la séance et affichage dans le déroulé.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { MaxHr } from '@/engine/runs'
import {
  appendNode, canMove, canWrap, defaultDuration, defaultTarget, duplicateNode, friseOf, isRepeat, moveNode, newRepeat, newStep, removeNode, replaceList,
  STEP_KINDS, stepTitle, targetText, unwrapNode, updateNode, wrapNode, zoneBpm,
} from '@/engine/runsteps'
import type { Paces, RunNode, RunRepeat, RunStep, RunStepKind, RunStepTarget } from '@/engine/types'
import { DurationInput, Icon, NumberInput, Segmented } from './kit'
import { GripHandle, SortableList, type HandleProps } from './sortable'

export const STEP_COLOR: Record<RunStepKind, string> = { echauffement: '#E0950F', course: 'var(--course)', recup: '#2E9E6A', retour: '#5B9CC9' }
const STEP_SHORT: Record<RunStepKind, string> = { echauffement: 'Échauff.', course: 'Course', recup: 'Récup', retour: 'Retour' }
const TARGETS: { value: RunStepTarget['type']; label: string }[] = [
  { value: 'aucune', label: 'Pas de cible' }, { value: 'allure', label: 'Allure' }, { value: 'zone', label: 'Zone de fréquence cardiaque' },
  { value: 'fc', label: 'Fréquence cardiaque personnalisée' }, { value: 'cadence', label: 'Cadence' },
]
const ZONE_NAMES = ['Récupération', 'Endurance', 'Tempo', 'Seuil', 'VMA']
const ZONE_DOTS = ['#9DBBD0', '#2E9E6A', '#E0B10F', '#E8731C', '#D13A2B']
const HR_SOURCE: Record<MaxHr['source'], string> = { profil: 'ton profil', activites: 'la plus haute vue par ta montre', age: 'estimée : 220 − âge', defaut: 'valeur par défaut' }

/** Menu déroulant natif (sur iPhone : la roue de sélection). */
export function Select<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <div className="relative">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}
        className="appearance-none w-full h-11 rounded-[12px] bg-surface2 pl-3 pr-9 text-[15.5px] font-semibold outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60" style={{ color: 'var(--text)' }}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <span className="pointer-events-none absolute right-3 top-1/2 text-muted" style={{ transform: 'translateY(-50%) rotate(90deg)' }}><Icon name="chevron" size={16} strokeWidth={2.4} /></span>
    </div>
  )
}

/** Frise : une barre par étape dépliée (largeur = durée, hauteur = intensité). */
export function Frise({ steps, paces, height = 22 }: { steps: RunNode[]; paces: Paces; height?: number }) {
  const segs = friseOf(steps, paces).slice(0, 400)
  const tot = segs.reduce((a, s) => a + s.minutes, 0) || 1
  if (!segs.length) return null
  return (
    <div className="flex items-end gap-px overflow-hidden rounded-[6px]" style={{ height }} aria-hidden data-testid="run-frise">
      {segs.map((s, i) => <div key={i} style={{ flex: `${s.minutes / tot} 0 0`, minWidth: 1, height: Math.max(3, Math.round(height * s.intensity)), background: STEP_COLOR[s.kind], borderRadius: '2px 2px 0 0' }} />)}
    </div>
  )
}

// ------------------------------------------------------------------ éditeur

interface Ctx {
  nodes: RunNode[]
  set: (n: RunNode[]) => void
  openId: string | null
  setOpen: (id: string | null) => void
  menuId: string | null
  setMenu: (id: string | null) => void
  maxHr?: MaxHr
}

interface MenuItem { label: string; icon: string; run: () => void; danger?: boolean; off?: boolean }
function Menu({ items, onClose }: { items: MenuItem[]; onClose: () => void }) {
  return (
    <>
      <div className="fixed inset-0 z-20" onClick={onClose} />
      <div role="menu" className="absolute right-1 top-full z-30 w-[236px] rounded-[14px] bg-surface py-1 overflow-hidden" style={{ boxShadow: 'var(--shadow-float), 0 0 0 1px var(--sep)' }}>
        {items.filter((i) => !i.off).map((i, k) => (
          <button key={i.label} role="menuitem" className="tap w-full flex items-center gap-3 px-4 h-11 text-left text-[15px] font-medium relative" style={{ color: i.danger ? 'var(--bad)' : 'var(--text)' }}
            onClick={() => { onClose(); i.run() }}>
            {k > 0 && <span className="absolute top-0 left-4 right-0 h-px bg-sep" />}
            <Icon name={i.icon} size={18} /> {i.label}
          </button>
        ))}
      </div>
    </>
  )
}

const Mini = ({ children }: { children: ReactNode }) => <div className="text-[12px] uppercase tracking-wide text-muted font-bold mt-3 mb-1.5 px-0.5">{children}</div>

function Stepper({ value, onChange, min = 1, max = 50, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <span className="inline-flex items-center rounded-full bg-surface p-0.5" role="group" aria-label={label}>
      <button aria-label="Une fois de moins" className="tap w-9 h-9 rounded-full flex items-center justify-center" style={{ color: 'var(--course)' }} onClick={() => onChange(Math.max(min, value - 1))}><Icon name="minus" size={17} strokeWidth={2.6} /></button>
      <b className="min-w-[24px] text-center text-[16px] num" data-testid="repeat-times">{value}</b>
      <button aria-label="Une fois de plus" className="tap w-9 h-9 rounded-full flex items-center justify-center" style={{ color: 'var(--course)' }} onClick={() => onChange(Math.min(max, value + 1))}><Icon name="plus" size={17} strokeWidth={2.6} /></button>
    </span>
  )
}

function RangeRow({ label, children, suffix }: { label: string; children: ReactNode; suffix?: string }) {
  return <div className="flex items-center gap-2"><span className="w-7 text-[14px] text-muted font-semibold">{label}</span>{children}{suffix && <span className="text-[13.5px] text-muted font-semibold">{suffix}</span>}</div>
}

function TargetFields({ t, onChange, maxHr }: { t: RunStepTarget; onChange: (t: RunStepTarget) => void; maxHr?: MaxHr }) {
  if (t.type === 'aucune') return <p className="text-[13px] text-muted mt-1.5 px-0.5">À la sensation : la montre ne t'alertera pas.</p>
  if (t.type === 'allure') return (
    <div className="flex flex-col gap-2 mt-2.5">
      <RangeRow label="De" suffix="/km"><DurationInput hours={false} compact value={t.from} onChange={(v) => v && onChange({ ...t, from: v })} /></RangeRow>
      <RangeRow label="à" suffix="/km"><DurationInput hours={false} compact value={t.to} onChange={(v) => v && onChange({ ...t, to: v })} /></RangeRow>
      <p className="text-[12.5px] text-muted px-0.5">Une allure précise ? Mets deux fois la même.</p>
    </div>
  )
  if (t.type === 'zone') return (
    <div className="flex flex-col gap-1.5 mt-2.5">
      {[1, 2, 3, 4, 5].map((z) => {
        const on = t.zone === z
        const b = maxHr ? zoneBpm(z, maxHr.value) : undefined
        return (
          <button key={z} aria-pressed={on} onClick={() => onChange({ type: 'zone', zone: z as 1 | 2 | 3 | 4 | 5 })}
            className="tap h-10 rounded-[11px] px-3 flex items-center gap-2.5 text-left text-[14px] font-semibold" style={{ background: on ? 'var(--surface)' : 'var(--surface2)', boxShadow: on ? 'inset 0 0 0 2px var(--course)' : undefined }}>
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: ZONE_DOTS[z - 1] }} />
            <span className="flex-1">Z{z} · {ZONE_NAMES[z - 1]}</span>
            {b && <span className="text-[12.5px] text-muted num">{z === 1 ? `< ${b.to}` : z === 5 ? `> ${b.from}` : `${b.from}–${b.to}`} bpm</span>}
          </button>
        )
      })}
      {maxHr && <p className="text-[12.5px] text-muted px-0.5">FC max {maxHr.value} bpm ({HR_SOURCE[maxHr.source]}). Tu peux la régler dans ton profil.</p>}
    </div>
  )
  const unit = t.type === 'fc' ? 'bpm' : 'pas/min'
  const [lo, hi] = t.type === 'fc' ? [60, 230] : [100, 230]
  return (
    <div className="flex flex-col gap-2 mt-2.5">
      <RangeRow label="De" suffix={unit}><NumberInput value={t.from} min={lo} max={hi} width={52} onChange={(v) => v !== undefined && onChange({ ...t, from: v })} /></RangeRow>
      <RangeRow label="à" suffix={unit}><NumberInput value={t.to} min={lo} max={hi} width={52} onChange={(v) => v !== undefined && onChange({ ...t, to: v })} /></RangeRow>
    </div>
  )
}

function DistanceField({ meters, onChange }: { meters: number; onChange: (m: number) => void }) {
  const [unit, setUnit] = useState<'m' | 'km'>(meters >= 3000 ? 'km' : 'm')
  return (
    <div className="flex items-center gap-2 mt-2.5">
      {unit === 'm'
        ? <NumberInput value={meters} min={50} max={20000} step={100} width={56} onChange={(v) => v && onChange(Math.round(v))} />
        : <NumberInput value={Math.round(meters / 100) / 10} min={0.5} max={100} step={0.5} width={56} onChange={(v) => v && onChange(Math.round(v * 1000))} />}
      <div className="w-[92px]"><Segmented value={unit} onChange={setUnit} options={[{ value: 'm', label: 'm' }, { value: 'km', label: 'km' }]} /></div>
    </div>
  )
}

function StepForm({ s, ctx }: { s: RunStep; ctx: Ctx }) {
  const set = (p: Partial<RunStep>) => ctx.set(updateNode(ctx.nodes, s.id, p))
  const d = s.duration
  return (
    <div className="px-3 pb-3 flex flex-col">
      <Mini>Type d'étape</Mini>
      <Segmented value={s.kind} onChange={(kind) => set({ kind })} options={STEP_KINDS.map((k) => ({ value: k, label: STEP_SHORT[k] }))} />
      <Mini>Durée</Mini>
      <Segmented value={d.type} onChange={(ty) => ty !== d.type && set({ duration: defaultDuration(s.kind, ty) })}
        options={[{ value: 'distance', label: 'Distance' }, { value: 'temps', label: 'Temps' }, { value: 'lap', label: 'Appui Lap' }]} />
      {d.type === 'distance' && <DistanceField key={s.id} meters={d.meters} onChange={(m) => set({ duration: { type: 'distance', meters: m } })} />}
      {d.type === 'temps' && <div className="mt-2.5"><DurationInput hours={s.kind === 'course'} compact value={d.seconds} onChange={(v) => v && set({ duration: { type: 'temps', seconds: v } })} /></div>}
      {d.type === 'lap' && <p className="text-[13px] text-muted mt-2 px-0.5">L'étape se termine quand tu appuies sur la touche Lap de ta montre.</p>}
      <Mini>Objectif d'intensité</Mini>
      <Select label="Objectif d'intensité" value={s.target.type} options={TARGETS} onChange={(v) => v !== s.target.type && set({ target: defaultTarget(v) })} />
      <TargetFields t={s.target} maxHr={ctx.maxHr} onChange={(target) => set({ target })} />
      <input className="w-full h-11 rounded-[12px] bg-surface2 px-3 mt-3 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[15px]" placeholder="Note (ex. trot, en côte)" aria-label="Note de l'étape"
        value={s.note ?? ''} onChange={(e) => set({ note: e.target.value || undefined })} />
      <div className="flex gap-2 mt-3">
        <button className="tap flex-1 h-10 rounded-[11px] bg-surface2 text-[14px] font-bold" onClick={() => { const r = duplicateNode(ctx.nodes, s.id); ctx.set(r.nodes); ctx.setOpen(r.id ?? null) }}>Dupliquer</button>
        <button className="tap flex-1 h-10 rounded-[11px] text-[14px] font-bold" style={{ background: 'rgba(255,69,58,.12)', color: 'var(--bad)' }} onClick={() => { ctx.set(removeNode(ctx.nodes, s.id)); ctx.setOpen(null) }}>Supprimer</button>
        <button className="tap flex-1 h-10 rounded-[11px] text-[14px] font-bold" style={{ background: 'var(--course)', color: 'var(--on-course)' }} onClick={() => ctx.setOpen(null)}>OK</button>
      </div>
    </div>
  )
}

function StepCard({ s, handle, ctx, inRepeat }: { s: RunStep; handle: HandleProps; ctx: Ctx; inRepeat: boolean }) {
  const open = ctx.openId === s.id
  const color = STEP_COLOR[s.kind]
  const title = stepTitle(s)
  const sub = [targetText(s.target, ctx.maxHr?.value), s.note].filter(Boolean).join(' · ')
  const ref = useRef<HTMLDivElement>(null)
  // étape ouverte : on la fait défiler pour qu'elle reste visible au-dessus du bas de feuille
  useEffect(() => { if (open) setTimeout(() => ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60) }, [open])
  return (
    <div ref={ref} className={`rounded-[14px] ${open || inRepeat ? 'bg-surface' : 'bg-surface2'}`} data-step={s.kind}
      style={{ scrollMarginTop: 12, scrollMarginBottom: 110, boxShadow: open ? `inset 5px 0 0 ${color}, inset 0 0 0 2px ${color}` : `inset 5px 0 0 ${color}` }}>
      <div className="relative flex items-center pl-1">
        <GripHandle handle={handle} label={`Déplacer : ${title}`} />
        <button onClick={() => ctx.setOpen(open ? null : s.id)} aria-expanded={open} className="tap flex-1 min-w-0 min-h-[54px] py-2 text-left">
          <div className="font-bold text-[15.5px] leading-tight truncate">{title}</div>
          <div className="text-[13px] text-muted mt-0.5 truncate num">{sub}</div>
        </button>
        <button aria-label={`Actions : ${title}`} aria-haspopup="menu" className="tap w-11 h-11 flex items-center justify-center text-muted" onClick={() => ctx.setMenu(ctx.menuId === s.id ? null : s.id)}><Icon name="more" size={22} strokeWidth={3.2} /></button>
        {ctx.menuId === s.id && (
          <Menu onClose={() => ctx.setMenu(null)} items={[
            { label: 'Dupliquer', icon: 'copy', run: () => ctx.set(duplicateNode(ctx.nodes, s.id).nodes) },
            { label: 'Répéter cette étape', icon: 'repeat', run: () => ctx.set(wrapNode(ctx.nodes, s.id)), off: !canWrap(ctx.nodes, s.id) },
            { label: 'Monter', icon: 'up', run: () => ctx.set(moveNode(ctx.nodes, s.id, -1)), off: !canMove(ctx.nodes, s.id, -1) },
            { label: 'Descendre', icon: 'down', run: () => ctx.set(moveNode(ctx.nodes, s.id, 1)), off: !canMove(ctx.nodes, s.id, 1) },
            { label: 'Supprimer', icon: 'trash', danger: true, run: () => ctx.set(removeNode(ctx.nodes, s.id)) },
          ]} />
        )}
      </div>
      {open && <StepForm s={s} ctx={ctx} />}
    </div>
  )
}

function RepeatBox({ r, handle, depth, ctx }: { r: RunRepeat; handle: HandleProps; depth: number; ctx: Ctx }) {
  return (
    <div className="rounded-[16px] p-1.5 flex flex-col gap-2" data-repeat={r.times}
      style={{ background: `color-mix(in srgb, var(--course) ${depth ? 7 : 10}%, var(--surface))`, boxShadow: 'inset 0 0 0 1.5px color-mix(in srgb, var(--course) 30%, transparent)' }}>
      <div className="relative flex items-center gap-1">
        <GripHandle handle={handle} label="Déplacer la répétition" />
        <span style={{ color: 'var(--course)' }}><Icon name="repeat" size={18} strokeWidth={2.2} /></span>
        <span className="font-bold text-[15px] ml-0.5">Répéter</span>
        <Stepper label="Nombre de fois" value={r.times} onChange={(times) => ctx.set(updateNode(ctx.nodes, r.id, { times }))} />
        <span className="font-bold text-[15px]">fois</span>
        <span className="flex-1" />
        <button aria-label="Actions : répétition" aria-haspopup="menu" className="tap w-10 h-10 flex items-center justify-center text-muted" onClick={() => ctx.setMenu(ctx.menuId === r.id ? null : r.id)}><Icon name="more" size={22} strokeWidth={3.2} /></button>
        {ctx.menuId === r.id && (
          <Menu onClose={() => ctx.setMenu(null)} items={[
            { label: 'Dupliquer', icon: 'copy', run: () => ctx.set(duplicateNode(ctx.nodes, r.id).nodes) },
            { label: 'Répéter ce groupe', icon: 'repeat', run: () => ctx.set(wrapNode(ctx.nodes, r.id)), off: !canWrap(ctx.nodes, r.id) },
            { label: 'Monter', icon: 'up', run: () => ctx.set(moveNode(ctx.nodes, r.id, -1)), off: !canMove(ctx.nodes, r.id, -1) },
            { label: 'Descendre', icon: 'down', run: () => ctx.set(moveNode(ctx.nodes, r.id, 1)), off: !canMove(ctx.nodes, r.id, 1) },
            { label: 'Retirer la répétition', icon: 'undo', run: () => ctx.set(unwrapNode(ctx.nodes, r.id)) },
            { label: 'Supprimer avec ses étapes', icon: 'trash', danger: true, run: () => ctx.set(removeNode(ctx.nodes, r.id)) },
          ]} />
        )}
      </div>
      <NodeList list={r.steps} parent={r.id} depth={depth + 1} ctx={ctx} />
      <button className="tap h-10 rounded-[12px] text-[14px] font-bold flex items-center justify-center gap-1.5" style={{ color: 'var(--course)' }}
        onClick={() => { const st = newStep('course'); ctx.set(appendNode(ctx.nodes, st, r.id)); ctx.setOpen(st.id) }}>
        <Icon name="plus" size={16} strokeWidth={2.6} /> Étape dans la répétition
      </button>
    </div>
  )
}

function NodeList({ list, parent, depth, ctx }: { list: RunNode[]; parent?: string; depth: number; ctx: Ctx }) {
  return (
    <SortableList items={list} onChange={(l) => ctx.set(replaceList(ctx.nodes, parent, l))}>
      {(n, { handle }) => (isRepeat(n)
        ? <RepeatBox r={n} handle={handle} depth={depth} ctx={ctx} />
        : <StepCard s={n} handle={handle} ctx={ctx} inRepeat={depth > 0} />)}
    </SortableList>
  )
}

/** Liste d'étapes d'une séance, avec « + Étape » et « Répétition » (ajoutés avant le retour au calme s'il est en dernier). */
export function StepsEditor({ steps, onChange, maxHr }: { steps: RunNode[]; onChange: (s: RunNode[]) => void; maxHr?: MaxHr }) {
  const [openId, setOpen] = useState<string | null>(null)
  const [menuId, setMenu] = useState<string | null>(null)
  const ctx: Ctx = { nodes: steps, set: onChange, openId, setOpen, menuId, setMenu, maxHr }
  const add = (node: RunNode) => {
    const last = steps[steps.length - 1]
    const beforeCool = last && !isRepeat(last) && last.kind === 'retour'
    onChange(beforeCool ? [...steps.slice(0, -1), node, last] : [...steps, node])
    if (!isRepeat(node)) setOpen(node.id)
  }
  return (
    <div className="flex flex-col gap-2.5" data-testid="steps-editor">
      {steps.length > 0
        ? <NodeList list={steps} depth={0} ctx={ctx} />
        : <p className="text-muted text-[14.5px] leading-snug px-1">Ajoute les étapes de ta séance dans l'ordre : échauffement, course, récup, retour au calme. Une répétition répète un groupe d'étapes (ex. 6 × 400 m).</p>}
      <div className="grid grid-cols-2 gap-2">
        <button className="tap h-11 rounded-[13px] text-[15px] font-bold flex items-center justify-center gap-1.5" style={{ background: 'color-mix(in srgb, var(--course) 14%, var(--surface))', color: 'var(--course)' }}
          onClick={() => add(steps.length ? newStep('course') : newStep('echauffement', { type: 'temps', seconds: 15 * 60 }))}><Icon name="plus" size={18} strokeWidth={2.6} /> Étape</button>
        <button className="tap h-11 rounded-[13px] text-[15px] font-bold flex items-center justify-center gap-1.5" style={{ background: 'color-mix(in srgb, var(--course) 14%, var(--surface))', color: 'var(--course)' }}
          onClick={() => add(newRepeat())}><Icon name="repeat" size={18} strokeWidth={2.2} /> Répétition</button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ affichage (déroulé de la séance)

export function RunStepsView({ steps, maxHr }: { steps: RunNode[]; maxHr?: number }) {
  const render = (list: RunNode[]): ReactNode => list.map((n) => (isRepeat(n)
    ? (
      <div key={n.id} className="rounded-[14px] p-2.5 flex flex-col gap-2.5" data-repeat={n.times}
        style={{ background: 'color-mix(in srgb, var(--course) 9%, transparent)', boxShadow: 'inset 0 0 0 1.5px color-mix(in srgb, var(--course) 26%, transparent)' }}>
        <div className="flex items-center gap-1.5 font-extrabold text-[15px]" style={{ color: 'var(--course)' }}><Icon name="repeat" size={17} strokeWidth={2.2} /> {n.times} fois</div>
        {render(n.steps)}
      </div>
    )
    : (
      <div key={n.id} className="flex gap-3">
        <div className="w-1 rounded-full shrink-0" style={{ background: STEP_COLOR[n.kind] }} />
        <div className="min-w-0">
          <div className="font-bold text-[16px] leading-snug">{stepTitle(n)}</div>
          {(n.target.type !== 'aucune' || n.note) && <div className="text-[14px] text-muted num">{[n.target.type !== 'aucune' ? targetText(n.target, maxHr) : '', n.note].filter(Boolean).join(' · ')}</div>}
        </div>
      </div>
    )))
  return <div className="flex flex-col gap-3" data-testid="run-steps">{render(steps)}</div>
}
