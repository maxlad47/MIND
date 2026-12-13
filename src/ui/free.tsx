// Écrans du mode libre : « Mes séances » (séances modèles + planning), éditeurs en feuille, « Séance en plus ».
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { allSessions } from '@/engine/adapt'
import { exerciseOf, isTimed } from '@/engine/exercises'
import { applyGroupDefaults, clearPlan, defaultGroup, describePlan, formatLabel, GROUP_COLOR, groupMembers, groupOf, letterOf, normalizeGroups } from '@/engine/formats'
import {
  describePlanning, duplicateTemplate, freeSports, runPacesOf, guidedSports, hasCarnet, librePaces, newRunTemplate, newTemplate, newTemplateExercise,
  planningOf, previewPlanning, RUN_TEMPLATE_KINDS, runPreset, runTemplateSummary, sportOf, templateMinutes, templatesOf, trainingDays, type FreeSport,
} from '@/engine/libre'
import { planningWarnings } from '@/engine/mix'
import { estimateSteps, stepsOf } from '@/engine/runsteps'
import { runKindLabel } from '@/engine/running'
import type { GroupSpec, LibrePlanning, Program, RunKind, RunTemplate, SessionTemplate, TemplateExercise } from '@/engine/types'
import { DAY_NAMES, DAY_SHORT, fmtPace, prettyDate, todayISO, weekday } from '@/engine/utils'
import { addCustomExercise, addExtraSession, addRenfoTemplates, currentUser, customExercisesOf, deleteTemplate, programOf, refuseRenfoTemplates, saveTemplate, setManualVma, setPlanning, useDB } from '@/lib/store'
import { Button, Card, Cover, EmptyState, Icon, ink, NumberInput, onColor, Segmented, SectionTitle, Sheet, SportIcon, toast, Toggle } from './kit'
import { maxHrOf } from './runs'
import { Frise, Select, StepsEditor } from './runsteps'
import { AddExerciseSheet, FormatChips, formatPatch, GroupParams, GroupTag, PlanEditor } from './formats'
import { GripHandle, SortableList } from './sortable'

const MUSCU = 'var(--muscu)'
const COURSE = 'var(--course)'
const colorOf = (sport: FreeSport) => (sport === 'course' ? COURSE : MUSCU)

function TemplateCover({ t, size = 56 }: { t: SessionTemplate; size?: number }) {
  const sport = sportOf(t)
  return (
    <Cover seed={t.id} sports={[sport]} scrim={false} className="rounded-[14px] shrink-0" style={{ width: size, height: size }}>
      <div className="absolute inset-0 flex items-center justify-center"><SportIcon sport={sport} size={Math.round(size * 0.42)} color="#fff" /></div>
    </Cover>
  )
}

/** Ligne de description d'un modèle (exercices pour la muscu, type, km et durée pour la course). */
export function templateMeta(t: SessionTemplate, program: Program): string {
  if (sportOf(t) === 'course') return program.libre ? runTemplateSummary(t, librePaces(program.libre)) : runKindLabel(t.run?.kind ?? 'ef')
  return `${t.exercises.length} exercice${t.exercises.length > 1 ? 's' : ''} · ${templateMinutes(t)} min`
}

const restLabel = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
const summary = (e: TemplateExercise) => {
  const timed = isTimed(e.exerciseId)
  const side = exerciseOf(e.exerciseId).perSide ? ' / côté' : ''
  const reps = e.repMin === e.repMax ? `${e.repMin}` : `${e.repMin}–${e.repMax}`
  return `${e.plan?.length ? describePlan(e) : `${e.sets} × ${reps}${timed ? ' s' : ''}${side}`} · repos ${restLabel(e.restSec)}${e.kg ? ` · ${String(e.kg).replace('.', ',')} kg` : ''}`
}

// ------------------------------------------------------------------ éditeur de séance modèle

function ExerciseRow({ e, handle, open, onToggle, onChange, onRemove, group, letter, names, onGroupChange, onUngroup }: {
  e: TemplateExercise; handle: Parameters<typeof GripHandle>[0]['handle']; open: boolean; onToggle: () => void; onChange: (p: Partial<TemplateExercise>) => void; onRemove: () => void
  /** Groupe auquel appartient l'exercice (superset, circuit…), sa lettre (A, B…) et les noms des exercices du groupe. */
  group?: GroupSpec; letter?: string; names?: string[]; onGroupChange?: (p: Partial<GroupSpec>) => void; onUngroup?: () => void
}) {
  const ex = exerciseOf(e.exerciseId)
  const timed = isTimed(e.exerciseId)
  const field = (label: string, node: ReactNode) => <div className="flex items-center justify-between gap-3"><span className="font-semibold text-[15px]">{label}</span>{node}</div>
  const fmt = formatLabel(e)
  const color = group ? GROUP_COLOR[group.kind] : undefined
  return (
    <div className="bg-surface2 rounded-[18px]" data-exercise={e.exerciseId} style={color ? { boxShadow: `inset 4px 0 0 ${color}` } : undefined}>
      <div className="flex items-center pl-1 pr-1">
        <GripHandle handle={handle} label={`Réordonner ${ex.name}`} />
        <button onClick={onToggle} aria-expanded={open} className="tap flex-1 min-w-0 min-h-[56px] py-2 text-left flex items-center gap-2 pr-2">
          <div className="min-w-0 flex-1">
            {(group || fmt) && (
              <div className="flex items-center gap-1.5 mb-0.5">
                {group && <GroupTag kind={group.kind} letter={letter} />}
                {fmt && <span className="inline-flex items-center h-5 rounded-full px-2 text-[11px] font-extrabold tracking-wide ink" style={{ background: 'color-mix(in srgb, var(--muscu) 18%, transparent)', ...ink(MUSCU) }}>{fmt}</span>}
              </div>
            )}
            <div className="font-bold text-[16px] leading-tight truncate">{ex.name}</div>
            <div className="text-[13px] text-muted num mt-0.5 truncate">{summary(e)}</div>
          </div>
          <span className="text-faint" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform .2s' }}><Icon name="chevron" size={18} /></span>
        </button>
      </div>
      {open && (
        <div className="px-4 pb-4 pt-1 flex flex-col gap-3">
          {group && names && onGroupChange && onUngroup && <GroupParams spec={group} names={names} onChange={onGroupChange} onUngroup={onUngroup} />}
          {!group && <FormatChips exerciseId={e.exerciseId} value={e.format} onChange={(f) => onChange(formatPatch(e, f))} />}
          {e.plan?.length && !group
            ? <PlanEditor value={e} onChange={(p) => onChange(p)} />
            : (<>
              {!group && field('Séries', <NumberInput value={e.sets} min={1} max={10} width={48} onChange={(v) => v !== undefined && onChange({ sets: v })} />)}
              {field(timed ? 'Durée min (s)' : 'Reps min', <NumberInput value={e.repMin} min={1} max={timed ? 300 : 50} step={timed ? 5 : 1} width={48} onChange={(v) => v !== undefined && onChange({ repMin: v, repMax: Math.max(e.repMax, v) })} />)}
              {field(timed ? 'Durée max (s)' : 'Reps max', <NumberInput value={e.repMax} min={1} max={timed ? 300 : 60} step={timed ? 5 : 1} width={48} onChange={(v) => v !== undefined && onChange({ repMax: v, repMin: Math.min(e.repMin, v) })} />)}
            </>)}
          {!group && field('Repos (s)', <NumberInput value={e.restSec} min={15} max={600} step={15} width={48} onChange={(v) => v !== undefined && onChange({ restSec: v })} />)}
          {!(e.plan?.length && !group) && field('Poids de départ (kg)', <NumberInput value={e.kg} min={0} max={600} step={2.5} width={48} onChange={(v) => onChange({ kg: v })} />)}
          <input className="w-full h-11 rounded-[12px] bg-surface px-3 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[15px]" placeholder="Note (facultatif)" value={e.note ?? ''} aria-label="Note" onChange={(ev) => onChange({ note: ev.target.value || undefined })} />
          <Button full variant="danger" small onClick={onRemove}><Icon name="trash" size={16} /> Retirer de la séance</Button>
        </div>
      )}
    </div>
  )
}

export function TemplateEditor({ open, onClose, program, template }: { open: boolean; onClose: () => void; program: Program; template?: SessionTemplate }) {
  const db = useDB()
  const [draft, setDraft] = useState<SessionTemplate>(() => newTemplate())
  const [openId, setOpenId] = useState<string | null>(null)
  const [pick, setPick] = useState(false)
  useEffect(() => { if (open) { setDraft(structuredClone(template ?? newTemplate())); setOpenId(null) } }, [open])
  const customs = customExercisesOf(db, program.clientId)
  const set = (id: string, patch: Partial<TemplateExercise>) => setDraft((d) => {
    const next = structuredClone(d)
    const e = next.exercises.find((x) => x.id === id)
    if (!e) return d
    if ('plan' in patch) clearPlan(e)
    Object.assign(e, patch)
    if (e.plan?.length) e.sets = e.plan.length
    normalizeGroups(next)
    return next
  })
  const setGroup = (gid: string, patch: Partial<GroupSpec>) => setDraft((d) => {
    const next = structuredClone(d)
    const g = next.groups?.find((x) => x.id === gid)
    if (g) Object.assign(g, patch)
    normalizeGroups(next)
    return next
  })
  const removeExercise = (id: string) => setDraft((d) => {
    const next = structuredClone(d)
    next.exercises = next.exercises.filter((x) => x.id !== id)
    normalizeGroups(next)
    return next
  })
  const valid = draft.name.trim().length > 0 && draft.exercises.length > 0
  const save = () => {
    saveTemplate(program.id, { ...draft, name: draft.name.trim() })
    toast(template ? 'Séance enregistrée' : 'Séance créée')
    onClose()
  }
  return (
    <>
      <Sheet open={open} onClose={onClose} title={template ? 'Modifier la séance' : 'Nouvelle séance'} tall>
        <div className="flex flex-col gap-4">
          <input className="w-full h-14 rounded-[16px] bg-surface2 px-4 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[19px] font-bold" placeholder="Nom (ex. Push, Pull, Legs)" aria-label="Nom de la séance" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          {draft.exercises.length === 0
            ? <p className="text-muted text-[14.5px] leading-snug px-1">Ajoute les exercices de cette séance dans l'ordre où tu les fais. Tu pourras régler les séries, les reps et le repos de chacun, et choisir un format (série lourde, combo, dégressive…) ou un groupe (superset, circuit, EMOM…).</p>
            : (
              <SortableList items={draft.exercises} onChange={(exercises) => setDraft({ ...draft, exercises })}>
                {(e, { handle }) => {
                  const g = groupOf(draft, e.id)
                  return (
                    <ExerciseRow e={e} handle={handle} open={openId === e.id} onToggle={() => setOpenId(openId === e.id ? null : e.id)} onChange={(p) => set(e.id, p)}
                      onRemove={() => removeExercise(e.id)}
                      group={g} letter={g ? letterOf(g.exerciseIds.indexOf(e.id)) : undefined}
                      names={g ? groupMembers(draft, g).map((m) => exerciseOf(m.exerciseId).name) : undefined}
                      onGroupChange={g ? (p) => setGroup(g.id, p) : undefined}
                      onUngroup={g ? () => setDraft((d) => ({ ...d, groups: (d.groups ?? []).filter((x) => x.id !== g.id) })) : undefined} />
                  )
                }}
              </SortableList>
            )}
          <Button variant="tinted" color={MUSCU} full onClick={() => setPick(true)}><Icon name="plus" size={18} strokeWidth={2.4} /> Ajouter un exercice</Button>
          <Button full disabled={!valid} onClick={save} color={MUSCU}>Enregistrer</Button>
          {!valid && <p className="text-[13px] text-muted text-center -mt-2">{draft.name.trim() ? 'Ajoute au moins un exercice.' : 'Donne un nom à ta séance.'}</p>}
          {template && (
            <div className="flex gap-2">
              <Button full variant="secondary" onClick={() => { saveTemplate(program.id, duplicateTemplate(draft)); toast('Séance dupliquée'); onClose() }}>Dupliquer</Button>
              <Button full variant="danger" onClick={() => { if (confirm(`Supprimer la séance « ${template.name} » ? Les séances futures prévues seront retirées, ton historique reste intact.`)) { deleteTemplate(program.id, template.id); toast('Séance supprimée'); onClose() } }}>Supprimer</Button>
            </div>
          )}
        </div>
      </Sheet>
      <AddExerciseSheet open={pick} onClose={() => setPick(false)} injuries={[]} warn={program.q.injuries} customs={customs}
        onCreateCustom={(name, muscle) => addCustomExercise(program.id, name, muscle)}
        existing={draft.exercises.filter((e) => !groupOf(draft, e.id)).map((e) => ({ id: e.id, label: exerciseOf(e.exerciseId).name }))}
        onAdd={(id, fmt) => {
          const e = newTemplateExercise(id)
          if (fmt !== 'classique') Object.assign(e, formatPatch(e, fmt))
          setDraft((d) => ({ ...d, exercises: [...d.exercises, e] })); setOpenId(e.id)
        }}
        onGroup={(kind, items) => setDraft((d) => {
          const next = structuredClone(d)
          const ids: string[] = []
          for (const it of items) {
            if ('existing' in it) ids.push(it.existing)
            else { const e = newTemplateExercise(it.exerciseId); next.exercises.push(e); ids.push(e.id) }
          }
          applyGroupDefaults(kind, next.exercises.filter((e) => ids.includes(e.id)))
          next.groups = [...(next.groups ?? []), defaultGroup(kind, ids)]
          normalizeGroups(next)
          return next
        })} />
    </>
  )
}

// ------------------------------------------------------------------ éditeur de séance de course modèle

const fmtMinutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`)

/**
 * Éditeur de séance de course. Avec `extra`, la même construction (type, étapes, allures) sert à une séance en plus le jour `extra.date` :
 * elle n'entre pas dans le carnet, sauf si le client coche « Garder dans mes séances ».
 */
export function RunTemplateEditor({ open, onClose, program, template, extra }: {
  open: boolean; onClose: () => void; program: Program; template?: SessionTemplate
  extra?: { date: string; onAdded: (sessionId: string, date: string) => void }
}) {
  const db = useDB()
  const paces = extra ? runPacesOf(program) : librePaces(program.libre ?? {})
  const canKeep = !!extra && hasCarnet(program) && freeSports(program).includes('course')
  const [keep, setKeep] = useState(false)
  const maxHr = maxHrOf(db, program.clientId)
  /** Le brouillon est toujours en étapes (un ancien modèle est converti à l'ouverture). */
  const load = (t: SessionTemplate): SessionTemplate => {
    const rt = t.run ?? runPreset('ef')
    return { ...t, run: { kind: rt.kind, steps: structuredClone(stepsOf(rt, paces)), ...(rt.note ? { note: rt.note } : {}) } }
  }
  /** Nouvelle séance : vierge (aucune étape, type à choisir). */
  const blank = (): SessionTemplate => ({ ...newRunTemplate(), run: { kind: 'ef', steps: [] } })
  const [draft, setDraft] = useState<SessionTemplate>(blank)
  const [kindSet, setKindSet] = useState(false)
  useEffect(() => { if (open) { setDraft(template ? load(structuredClone(template)) : blank()); setKindSet(!!template); setKeep(false) } }, [open])
  const run = draft.run ?? { kind: 'ef' as RunKind, steps: [] }
  const steps = run.steps ?? []
  const setRun = (p: Partial<RunTemplate>) => setDraft((d) => ({ ...d, run: { ...(d.run ?? { kind: 'ef' as RunKind }), ...p } }))
  const pickKind = (kind: RunKind | '') => { if (kind) { setRun({ kind }); setKindSet(true) } }
  const est = estimateSteps(steps, paces)
  const named = draft.name.trim().length > 0 || (!!extra && !keep) // séance en plus : le nom est facultatif (sinon, le type)
  const valid = named && kindSet && est.steps > 0
  const missing = !named ? 'Donne un nom à ta séance' : !kindSet ? 'Choisis le type de séance' : 'Ajoute au moins une étape'
  const final = (): SessionTemplate => ({ ...draft, sport: 'course', exercises: [], name: draft.name.trim(), run: { kind: run.kind, steps, ...(run.note ? { note: run.note } : {}) } })
  const addExtra = () => {
    if (!extra) return
    const t = { ...final(), name: draft.name.trim() || runKindLabel(run.kind) }
    if (keep) saveTemplate(program.id, t)
    const id = addExtraSession(program.id, keep ? { templateId: t.id } : { run: t }, todayISO(), extra.date)
    onClose()
    if (id) extra.onAdded(id, extra.date)
    else toast('Impossible d\'ajouter une séance ce jour-là')
  }
  const save = () => {
    if (extra) return addExtra()
    saveTemplate(program.id, final())
    toast(template ? 'Séance enregistrée' : 'Séance de course créée')
    onClose()
  }
  return (
    <Sheet open={open} onClose={onClose} title={extra ? 'Séance de course en plus' : template ? 'Modifier la séance de course' : 'Nouvelle séance de course'} tall>
      <div className="flex flex-col gap-3">
        <input className="w-full h-14 rounded-[16px] bg-surface2 px-4 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[19px] font-bold" placeholder={extra && !keep ? 'Nom (facultatif)' : 'Nom (ex. 10 × 400 m, 10 km du samedi)'} aria-label="Nom de la séance" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <div className="flex items-center gap-3">
          <span className="font-semibold text-[15px] shrink-0">Type</span>
          <div className="flex-1"><Select<RunKind | ''> label="Type de séance" value={kindSet ? run.kind : ''} options={[...(kindSet ? [] : [{ value: '' as const, label: 'Choisir…' }]), ...RUN_TEMPLATE_KINDS.map((k) => ({ value: k.kind, label: k.label }))]} onChange={pickKind} /></div>
        </div>
        <div className="text-[13px] uppercase tracking-wide text-muted font-medium px-1 mt-1 -mb-0.5">Étapes</div>
        <StepsEditor steps={steps} maxHr={maxHr} onChange={(s) => setRun({ steps: s })} />
        <input className="w-full h-11 rounded-[12px] bg-surface2 px-3 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[15px]" placeholder="Note sur la séance (facultatif)" aria-label="Note" value={run.note ?? ''} onChange={(e) => setRun({ note: e.target.value || undefined })} />
        {canKeep && (
          <div className="flex items-center gap-3 bg-surface2 rounded-[14px] px-4 py-3">
            <div className="flex-1 min-w-0"><div className="font-semibold text-[15px]">Garder dans mes séances</div><div className="text-[13px] text-muted leading-snug">Pour la reprendre plus tard ou la mettre dans ton planning.</div></div>
            <Toggle checked={keep} onChange={() => setKeep(!keep)} label="Garder dans mes séances" />
          </div>
        )}
        {template && !extra && (
          <div className="flex gap-2">
            <Button full small variant="secondary" onClick={() => { saveTemplate(program.id, duplicateTemplate(final())); toast('Séance dupliquée'); onClose() }}>Dupliquer la séance</Button>
            <Button full small variant="danger" onClick={() => { if (confirm(`Supprimer la séance « ${template.name} » ? Les séances futures prévues seront retirées, ton historique reste intact.`)) { deleteTemplate(program.id, template.id); toast('Séance supprimée'); onClose() } }}>Supprimer</Button>
          </div>
        )}
        {/* bas de feuille : estimation, frise, enregistrer */}
        <div className="sticky bottom-0 -mx-5 px-5 pt-2.5 pb-1 mt-1 glass-strong" style={{ boxShadow: '0 -1px 0 var(--sep)' }}>
          <Frise steps={steps} paces={paces} />
          <div className="flex items-center gap-3 mt-2">
            <div className="flex-1 min-w-0" data-testid="run-summary">
              <div className="text-[15.5px] font-bold num leading-tight">{est.steps ? `≈ ${String(est.km).replace('.', ',')} km · ${fmtMinutes(est.minutes)}` : 'Aucune étape'}</div>
              <div className="text-[12.5px] text-muted leading-tight mt-0.5">{!valid ? missing : est.laps ? 'Estimé, hors étapes « Lap »' : 'Estimé'}</div>
            </div>
            <Button small disabled={!valid} onClick={save} color={COURSE}>{extra ? 'Ajouter' : 'Enregistrer'}</Button>
          </div>
        </div>
      </div>
    </Sheet>
  )
}

// ------------------------------------------------------------------ allures de la course perso

function PacesCard({ program }: { program: Program }) {
  const plan = program.libre!
  const paces = librePaces(plan)
  const src = paces.source === 'montre'
    ? `Déduites de tes sorties enregistrées par ta montre (meilleure performance des 4 derniers mois) : VMA estimée ${String(paces.vma).replace('.', ',')} km/h. Elles se mettent à jour toutes seules.`
    : paces.source === 'manuel'
      ? `D'après la VMA que tu as saisie (${String(paces.vma).replace('.', ',')} km/h). Dès que ta montre aura enregistré des sorties, ses allures passeront en priorité.`
      : 'Valeurs par défaut. Relie ta montre (Profil → Montre) ou saisis ta VMA pour des allures justes.'
  const rows: [string, number][] = [['EF', paces.ef], ['Seuil', paces.seuil], ['10 km', paces.dix], ['VMA', paces.vmaPace]]
  return (
    <Card className="p-4">
      <p className="text-[13.5px] text-muted leading-snug" data-testid="paces-source">{src}</p>
      <div className="grid grid-cols-4 gap-2 mt-3">
        {rows.map(([l, v]) => <div key={l} className="bg-surface2 rounded-[14px] py-2 text-center"><div className="text-[12px] text-muted font-semibold">{l}</div><div className="text-[15px] font-extrabold num">{fmtPace(v)}</div></div>)}
      </div>
      {paces.source !== 'montre' && (
        <div className="flex items-center justify-between gap-3 mt-3">
          <span className="font-semibold text-[15px]">Ma VMA</span>
          <NumberInput value={plan.manualVma} min={8} max={25} step={0.5} suffix="km/h" onChange={(v) => setManualVma(program.id, v)} />
        </div>
      )}
    </Card>
  )
}

// ------------------------------------------------------------------ éditeur de planning

export function DayToggles({ days, onChange, color = MUSCU }: { days: number[]; onChange: (d: number[]) => void; color?: string }) {
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {DAY_SHORT.map((d, i) => {
        const on = days.includes(i)
        return (
          <button key={i} aria-label={DAY_NAMES[i]} aria-pressed={on} onClick={() => onChange(on ? days.filter((x) => x !== i) : [...days, i].sort())}
            className="tap aspect-[3/4] rounded-[16px] text-[19px] font-bold" style={{ background: on ? color : 'var(--surface2)', color: on ? '#fff' : 'var(--text)' }}>{d}</button>
        )
      })}
    </div>
  )
}

function fixedFrom(p: LibrePlanning, ids: string[]): Extract<LibrePlanning, { mode: 'fixe' }> {
  if (p.mode === 'fixe') return p
  const days: (string | null)[] = [null, null, null, null, null, null, null]
  const order = p.order.length ? p.order : ids
  trainingDays(p).forEach((d, i) => { days[d] = order.length ? order[i % order.length] : null })
  return { mode: 'fixe', days }
}
function rotationFrom(p: LibrePlanning, ids: string[]): Extract<LibrePlanning, { mode: 'rotation' }> {
  if (p.mode === 'rotation') return p
  const seen: string[] = []
  p.days.forEach((id) => { if (id && !seen.includes(id)) seen.push(id) })
  return { mode: 'rotation', days: trainingDays(p), order: [...seen, ...ids.filter((id) => !seen.includes(id))] }
}

export function PlanningEditor({ open, onClose, program, sport = 'muscu' }: { open: boolean; onClose: () => void; program: Program; sport?: FreeSport }) {
  const plan = program.libre!
  const templates = templatesOf(plan, sport)
  const ids = templates.map((t) => t.id)
  const color = colorOf(sport)
  const current = planningOf(plan, sport)
  const [draft, setDraft] = useState<LibrePlanning>(current)
  useEffect(() => { if (open) setDraft(structuredClone(current)) }, [open])
  const name = (id: string) => plan.templates.find((t) => t.id === id)?.name ?? '—'
  const preview = useMemo(() => (open ? previewPlanning(program, draft, todayISO(), 14, sport) : []), [open, draft, program])
  // sport guidé par MIND à côté : ce qui gênerait ses séances clés, avant même d'enregistrer
  const warns = useMemo(() => planningWarnings(program, preview, librePaces(plan)), [preview, program])
  const valid = draft.mode === 'fixe' || (draft.days.length > 0 && draft.order.length > 0)
  return (
    <Sheet open={open} onClose={onClose} title={sport === 'course' ? 'Mon planning de course' : 'Mon planning'} tall>
      <div className="flex flex-col gap-4">
        <Segmented value={draft.mode} onChange={(m) => setDraft(m === 'fixe' ? fixedFrom(draft, ids) : rotationFrom(draft, ids))}
          options={[{ value: 'fixe', label: 'Jours fixes' }, { value: 'rotation', label: 'À la suite' }]} />
        <p className="text-[14px] text-muted leading-snug px-1">
          {draft.mode === 'fixe'
            ? 'Chaque jour de la semaine a sa séance, ou reste en repos. Une séance manquée reste simplement manquée.'
            : 'Coche tes jours d\'entraînement : MIND enchaîne tes séances A → B → C → A… Une séance manquée ne prend pas ton tour.'}
        </p>

        {draft.mode === 'fixe' ? (
          <div className="flex flex-col gap-2.5">
            {DAY_NAMES.map((dn, i) => {
              const cur = draft.days[i]
              const options: [string | null, string][] = [[null, sport === 'course' ? 'Pas de course' : 'Repos'], ...templates.map((t) => [t.id, t.name] as [string, string])]
              return (
                <div key={i} className="bg-surface2 rounded-[18px] p-3">
                  <div className="font-bold capitalize mb-2 px-1">{dn}</div>
                  <div className="flex flex-wrap gap-2">
                    {options.map(([id, label]) => {
                      const on = cur === id
                      return <button key={id ?? 'repos'} aria-pressed={on} onClick={() => setDraft({ ...draft, days: draft.days.map((x, j) => (j === i ? id : x)) })}
                        className="tap min-h-[44px] px-4 rounded-full text-[15px] font-semibold" style={{ background: on ? (id ? color : 'var(--surface3)') : 'var(--surface)', color: on && id ? '#fff' : 'var(--text)' }}>{label}</button>
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <>
            <DayToggles days={draft.days} color={color} onChange={(days) => setDraft({ ...draft, days })} />
            <div className="text-[13px] uppercase tracking-wide text-muted font-medium px-1 -mb-1">Ordre des séances</div>
            <SortableList items={draft.order.map((id) => ({ id }))} onChange={(l) => setDraft({ ...draft, order: l.map((x) => x.id) })}>
              {(it, { handle, index }) => (
                <div className="bg-surface2 rounded-[16px] flex items-center pl-1 pr-1">
                  <GripHandle handle={handle} label={`Réordonner ${name(it.id)}`} />
                  <span className="w-7 h-7 rounded-full text-[13px] font-extrabold flex items-center justify-center text-white shrink-0" style={{ background: color }}>{index + 1}</span>
                  <span className="flex-1 min-w-0 truncate font-bold px-3">{name(it.id)}</span>
                  <button aria-label={`Retirer ${name(it.id)} de la rotation`} className="tap w-11 h-11 flex items-center justify-center text-muted" onClick={() => setDraft({ ...draft, order: draft.order.filter((x) => x !== it.id) })}><Icon name="x" size={17} strokeWidth={2.4} /></button>
                </div>
              )}
            </SortableList>
            {templates.some((t) => !draft.order.includes(t.id)) && (
              <div className="flex flex-wrap gap-2">
                {templates.filter((t) => !draft.order.includes(t.id)).map((t) => (
                  <button key={t.id} className="tap min-h-[44px] px-4 rounded-full text-[15px] font-semibold bg-surface2 flex items-center gap-1.5" onClick={() => setDraft({ ...draft, order: [...draft.order, t.id] })}><Icon name="plus" size={15} strokeWidth={2.6} /> {t.name}</button>
                ))}
              </div>
            )}
            <p className="text-[13.5px] text-muted px-1">{draft.days.length} séance{draft.days.length > 1 ? 's' : ''} par semaine.</p>
          </>
        )}

        {preview.length > 0 && (
          <div className="bg-surface2 rounded-[18px] p-3.5">
            <div className="text-[12px] uppercase tracking-wide text-muted font-semibold mb-2">Tes 2 prochaines semaines</div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {preview.map((s) => <span key={s.date} className="text-[14px]"><span className="text-muted capitalize">{DAY_NAMES[weekday(s.date)].slice(0, 3)}. {Number(s.date.slice(8))}</span> <b>{name(s.templateId)}</b>{warns.has(`${s.date}|${s.templateId}`) && <span className="ml-1 align-middle inline-block" style={{ color: 'var(--warn)' }} aria-label="Avertissement"><Icon name="alert" size={14} strokeWidth={2.4} /></span>}</span>)}
            </div>
          </div>
        )}
        {warns.size > 0 && (
          <div className="rounded-[18px] p-3.5" data-testid="planning-warnings" style={{ background: 'color-mix(in srgb, var(--warn) 13%, var(--surface))', boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--warn) 28%, transparent)' }}>
            <div className="flex gap-2.5"><span style={{ color: 'var(--warn)' }}><Icon name="alert" size={20} /></span>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-[15px]">MIND te prévient</div>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {preview.filter((s) => warns.has(`${s.date}|${s.templateId}`)).map((s) => (
                    <li key={s.date} className="text-[13.5px] leading-snug"><span className="text-muted capitalize">{DAY_NAMES[weekday(s.date)].slice(0, 3)}. {Number(s.date.slice(8))} · {name(s.templateId)} :</span> {warns.get(`${s.date}|${s.templateId}`)!.join(' · ')}</li>
                  ))}
                </ul>
                <p className="text-[12.5px] text-muted mt-1.5 leading-snug">C'est toi qui décides : tu peux enregistrer quand même.</p>
              </div></div>
          </div>
        )}
        <Button full disabled={!valid} color={color} onClick={() => { setPlanning(program.id, draft, sport); toast('Planning enregistré'); onClose() }}>Enregistrer le planning</Button>
        {!valid && <p className="text-[13px] text-muted text-center -mt-2">Coche au moins un jour et garde au moins une séance dans la rotation.</p>}
      </div>
    </Sheet>
  )
}

// ------------------------------------------------------------------ modèles tout faits : renfo coureur

/**
 * Course en mode libre : MIND ne génère pas de renfo, mais propose 2 modèles « Renfo coureur » tout faits
 * (sans matériel, et avec élastique), à ajouter à « Mes séances ». La proposition disparaît pour de bon
 * dès qu'elle est acceptée ou refusée (réponse gardée dans le programme, donc suivie par le compte).
 */
function RenfoTemplatesCard({ program, className = '' }: { program: Program; className?: string }) {
  const names = ['Renfo coureur · sans matériel', 'Renfo coureur · avec élastique']
  const have = new Set((program.libre?.templates ?? []).map((t) => t.name))
  if (!freeSports(program).includes('muscu') || program.libre?.renfoOffer || names.every((n) => have.has(n))) return null
  return (
    <Card className={`p-4 ${className}`} style={{ background: 'color-mix(in srgb, var(--course) 11%, var(--surface))' }}>
      <div className="flex gap-3" data-testid="renfo-offer">
        <span style={{ color: 'var(--course)' }}><SportIcon sport="course" size={22} /></span>
        <div className="flex-1">
          <div className="font-bold">Tu cours ? Deux séances de renfo toutes prêtes</div>
          <p className="text-[14px] text-muted mt-0.5 leading-snug">Un circuit de gainage, de force et de pliométrie pensé pour les coureurs : « sans matériel » et « avec élastique ». Tu les ajoutes à tes séances, tu les modifies comme tu veux.</p>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <Button small color="var(--course)" onClick={() => { addRenfoTemplates(program.id); toast('Séances de renfo ajoutées') }}>Ajouter à mes séances</Button>
        <Button small variant="secondary" onClick={() => { refuseRenfoTemplates(program.id); toast('C\'est noté, on ne te le propose plus') }}>Non merci</Button>
      </div>
    </Card>
  )
}

/** Tuile « Nouvelle séance » d'un sport (les deux sont côte à côte en haut de « Mes séances »). */
function NewTemplateTile({ sport, onClick }: { sport: FreeSport; onClick: () => void }) {
  const color = colorOf(sport)
  return (
    <button onClick={onClick} className="tap flex items-center gap-3 rounded-[18px] p-3 min-h-[64px] text-left" style={{ background: `color-mix(in srgb, ${color} 13%, var(--surface))` }}>
      <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: color, color: onColor(color) }}><Icon name="plus" size={20} strokeWidth={2.6} /></span>
      <span className="min-w-0">
        <span className="block text-[12.5px] text-muted font-semibold leading-tight">Nouvelle séance</span>
        <span className="block text-[17px] font-extrabold leading-tight" style={{ color }}>{sport === 'course' ? 'Course' : 'Muscu'}</span>
      </span>
    </button>
  )
}

// ------------------------------------------------------------------ « Mes séances »

export function FreeSessionsView({ clientId }: { clientId: string }) {
  const db = useDB()
  const program = programOf(db, clientId)
  const [editing, setEditing] = useState<SessionTemplate | 'new' | null>(null)
  const [runEditing, setRunEditing] = useState<SessionTemplate | 'new' | null>(null)
  const [planning, setPlanningOpen] = useState<FreeSport | null>(null)
  const [planSport, setPlanSport] = useState<FreeSport>('muscu')
  const [extra, setExtra] = useState(false)
  const setPlanning_ = (sp: FreeSport | null) => { if (sp) setPlanSport(sp); setPlanningOpen(sp) }
  const today = todayISO()
  const plan = program?.libre
  if (!program || !plan || !hasCarnet(program)) return <EmptyState icon="program" title="Pas de séances" text="Ce compte n'a pas de séances à lui : tout son programme est accompagné par MIND." />

  // « Séance en plus » : seulement pour le client lui-même (pas depuis la fiche d'un client vue par le coach)
  const self = currentUser(db)?.id === clientId
  const isLibreProgram = program.mode === 'libre'
  // sports gérés par le client ; un sport accompagné par MIND n'apparaît pas ici (ses anciennes séances restent gardées)
  const sports = freeSports(program)
  const ownMuscu = sports.includes('muscu')
  const ownRuns = sports.includes('course')
  const guided = guidedSports(program)
  const muscuT = ownMuscu ? templatesOf(plan, 'muscu') : []
  const runT = templatesOf(plan, 'course')
  const next = (t: SessionTemplate) => allSessions(program).filter((s) => s.templateId === t.id && !s.extra && s.status === 'prevue' && s.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0]
  const open = (t: SessionTemplate) => (sportOf(t) === 'course' ? setRunEditing(t) : setEditing(t))

  const list = (ts: SessionTemplate[], sport: FreeSport) => (
    <div className="flex flex-col gap-2.5">
      {ts.map((t) => {
        const n = next(t)
        const inPlanning = sport === 'muscu' ? ownMuscu : ownRuns
        return (
          <Card key={t.id} onClick={() => open(t)} className="p-3 flex items-center gap-3.5">
            <TemplateCover t={t} size={64} />
            <div className="flex-1 min-w-0">
              <div className="text-[18px] font-extrabold tracking-tight truncate">{t.name}</div>
              <div className="text-[13px] text-muted mt-0.5 truncate">{templateMeta(t, program)}</div>
              <div className="text-[12.5px] text-muted mt-0.5 truncate cap-first">{n ? `Prochaine : ${prettyDate(n.date)}` : inPlanning ? 'Pas dans le planning' : 'En pause : ta course suit le plan MIND'}</div>
            </div>
            <Icon name="chevron" size={18} color="var(--faint)" />
          </Card>
        )
      })}
    </div>
  )
  const reminder = (sport: FreeSport) => (
    <Card className="p-4 mt-3" style={{ background: `color-mix(in srgb, ${colorOf(sport)} 13%, var(--surface))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${colorOf(sport)} 30%, transparent)` }}>
      <div className="flex gap-3"><span style={{ color: colorOf(sport) }}><Icon name="calendar" /></span>
        <div className="flex-1"><div className="font-bold">{sport === 'course' ? 'Place tes sorties dans ta semaine' : 'Dernière étape : ton planning'}</div><p className="text-[14px] text-muted mt-0.5 leading-snug">{sport === 'course' ? 'Choisis tes jours de course (ex. samedi = 10 km), ou un nombre de sorties par semaine à la suite.' : 'Choisis les jours où tu t\'entraînes pour que MIND place tes séances dans ta semaine.'}</p>
          <div className="mt-3"><Button small color={colorOf(sport)} onClick={() => setPlanning_(sport)}>Régler mon planning</Button></div></div></div>
    </Card>
  )
  // plannings : une ligne par sport, dans une seule carte
  const plannings: FreeSport[] = [...(muscuT.length ? ['muscu' as const] : []), ...(ownRuns && runT.length ? ['course' as const] : [])]
  const firstSport: FreeSport = ownMuscu ? 'muscu' : 'course'
  const planningRow = (sport: FreeSport, i: number) => {
    const pl = planningOf(plan, sport)
    const color = colorOf(sport)
    return (
      <button key={sport} onClick={() => setPlanning_(sport)} className="tap w-full flex items-center gap-3 px-4 py-3 text-left relative min-h-[64px]">
        <span style={{ color }}><Icon name="calendar" /></span>
        <span className="flex-1 min-w-0">
          <span className="block font-bold">{sport === 'course' ? 'Course' : 'Muscu'} · {pl.mode === 'fixe' ? 'jours fixes' : 'à la suite'}</span>
          <span className="block text-[13.5px] text-muted mt-0.5 leading-snug">{describePlanning(plan, sport)}</span>
        </span>
        <Icon name="chevron" size={18} color="var(--faint)" />
        {i > 0 && <span className="absolute top-0 right-0 h-px bg-sep" style={{ left: 52 }} />}
      </button>
    )
  }
  const empty = muscuT.length === 0 && (ownRuns ? runT.length === 0 : true)
  /** Le sport accompagné par MIND à côté du carnet : où le retrouver. */
  const guidedNote = !isLibreProgram && guided.length > 0 && (
    <Card className="p-4 mb-4" style={{ background: `color-mix(in srgb, ${colorOf(guided[0])} 11%, var(--surface))` }}>
      <div className="flex gap-3" data-testid="guided-note"><span style={{ color: colorOf(guided[0]) }}><SportIcon sport={guided[0]} size={22} /></span>
        <div className="flex-1"><div className="font-bold">{guided[0] === 'course' ? 'Ta course suit ton plan MIND' : 'Ta muscu suit ton programme MIND'}</div>
          <p className="text-[14px] text-muted mt-0.5 leading-snug">Tu la retrouves dans « Programme » et « Aujourd'hui ». Ici, tes propres séances de {firstSport === 'muscu' ? 'muscu' : 'course'} : MIND les place dans ta semaine selon ton planning et te prévient si l'une d'elles gêne une séance clé.</p></div></div>
    </Card>
  )

  return (
    <div>
      {guidedNote}
      {empty && (
        <div className="flex flex-col items-center text-center pt-1 mb-5">
          <div className="w-[56px] h-[56px] rounded-[19px] flex items-center justify-center mb-3" style={{ background: `linear-gradient(145deg, color-mix(in srgb, ${colorOf(firstSport)} 30%, transparent), color-mix(in srgb, ${colorOf(firstSport)} 10%, transparent))`, color: colorOf(firstSport) }}><Icon name="program" size={26} /></div>
          <div className="t-title3">Crée ta première séance</div>
          <p className="text-muted text-[14.5px] max-w-[300px] leading-snug mt-1.5">{ownMuscu ? `Une séance de muscu (ex. Push)${ownRuns ? ' ou de course (ex. 10 × 400 m)' : ''}` : 'Une séance de course (ex. 10 × 400 m, sortie longue)'}, puis règle ton planning. MIND te montre ce que tu as fait la dernière fois.</p>
        </div>
      )}

      {/* créer une séance : muscu et course au même endroit */}
      <div className={`grid gap-2.5 ${ownRuns && ownMuscu ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {ownMuscu && <NewTemplateTile sport="muscu" onClick={() => setEditing('new')} />}
        {ownRuns && <NewTemplateTile sport="course" onClick={() => setRunEditing('new')} />}
      </div>
      {self && (
        <Card onClick={() => setExtra(true)} className="p-3 mt-2.5 flex items-center gap-3 min-h-[64px]">
          <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-surface2" style={{ color: 'var(--accent)' }}><Icon name="bolt" size={20} /></span>
          <span className="flex-1 min-w-0">
            <span className="block font-bold">Séance en plus</span>
            <span className="block text-[13px] text-muted leading-snug">Aujourd'hui, sans toucher à ton planning</span>
          </span>
          <Icon name="chevron" size={18} color="var(--faint)" />
        </Card>
      )}

      {empty ? (<>
        <div className="w-full bg-surface rounded-[18px] mt-5 text-left" style={{ boxShadow: 'var(--shadow-card)' }}>
          {[['1', 'Crée tes séances', ownRuns && ownMuscu ? 'Muscu : des exercices · Course : fractionné, EF, sortie longue…' : ownRuns ? 'Fractionné, EF, sortie longue, côtes…' : 'Des exercices, dans l\'ordre où tu les fais'], ['2', 'Règle ton planning', ownRuns && ownMuscu ? 'Muscu et course chacun le leur, dans le même agenda' : guided.length && !isLibreProgram ? 'Tes jours à toi, à côté de ton plan MIND' : 'Les jours où tu t\'entraînes'], ['3', 'Entraîne-toi', 'Avec ta dernière performance sous les yeux']].map(([n, t, sub], i) => (
            <div key={n} className="flex items-center gap-3 px-3.5 py-2.5 relative">
              <div className="w-[26px] h-[26px] rounded-full flex items-center justify-center text-[13px] font-bold text-white shrink-0" style={{ background: colorOf(firstSport) }}>{n}</div>
              <div className="min-w-0"><div className="font-semibold text-[15px] leading-tight">{t}</div><div className="text-[12.5px] text-muted leading-snug truncate">{sub}</div></div>
              {i < 2 && <span className="absolute bottom-0 right-0 h-px bg-sep" style={{ left: 54 }} />}
            </div>
          ))}
        </div>
        <RenfoTemplatesCard program={program} className="mt-4" />
      </>) : (<>
        {muscuT.length > 0 && trainingDays(plan.planning).length === 0 && reminder('muscu')}
        {ownRuns && runT.length > 0 && trainingDays(planningOf(plan, 'course')).length === 0 && reminder('course')}

        {muscuT.length > 0 && (<>
          <SectionTitle>Musculation</SectionTitle>
          {list(muscuT, 'muscu')}
        </>)}

        {ownRuns && runT.length > 0 && (<>
          <SectionTitle>Course</SectionTitle>
          {list(runT, 'course')}
        </>)}
        <RenfoTemplatesCard program={program} className="mt-4" />

        {plannings.length > 0 && (<>
          <SectionTitle>{plannings.length > 1 ? 'Plannings' : 'Planning'}</SectionTitle>
          <Card className="overflow-hidden">{plannings.map(planningRow)}</Card>
        </>)}

        {ownRuns && runT.length > 0 && (<>
          <SectionTitle>Mes allures</SectionTitle>
          <PacesCard program={program} />
        </>)}
      </>)}

      <TemplateEditor open={editing !== null} onClose={() => setEditing(null)} program={program} template={editing && editing !== 'new' ? editing : undefined} />
      <RunTemplateEditor open={runEditing !== null} onClose={() => setRunEditing(null)} program={program} template={runEditing && runEditing !== 'new' ? runEditing : undefined} />
      <PlanningEditor key={planSport} open={planning !== null} onClose={() => setPlanning_(null)} program={program} sport={planSport} />
      {self && <ExtraSessionSheet open={extra} onClose={() => setExtra(false)} program={program} />}
    </div>
  )
}

// ------------------------------------------------------------------ « Séance en plus »

/** Les deux façons d'ajouter une course : construite comme une séance du carnet, ou sortie libre (km, temps, ressenti). */
export function ExtraRunOptions({ onBuild, onFree }: { onBuild: () => void; onFree: () => void }) {
  return (
    <>
      <button className="tap flex items-center gap-3 bg-surface2 rounded-[18px] px-4 text-left min-h-[56px]" onClick={onBuild}>
        <SportIcon sport="course" size={20} /><span className="min-w-0 flex-1"><span className="font-bold block">Séance de course</span><span className="text-[13px] text-muted block">Type, étapes, allures : je la construis</span></span>
      </button>
      <button className="tap flex items-center gap-3 bg-surface2 rounded-[18px] px-4 text-left min-h-[56px]" onClick={onFree}>
        <SportIcon sport="course" size={20} /><span className="min-w-0 flex-1"><span className="font-bold block">Sortie libre</span><span className="text-[13px] text-muted block">Juste km, temps, ressenti</span></span>
      </button>
    </>
  )
}

export function ExtraSessionSheet({ open, onClose, program }: { open: boolean; onClose: () => void; program: Program }) {
  const nav = useNavigate()
  const [runOpen, setRunOpen] = useState(false)
  const plan = program.libre
  if (!plan) return null
  const sports = freeSports(program)
  const go = (src: Parameters<typeof addExtraSession>[1]) => {
    const id = addExtraSession(program.id, src)
    onClose()
    if (id) nav(`/session/${id}`)
  }
  return (
    <>
    <RunTemplateEditor open={runOpen} onClose={() => setRunOpen(false)} program={program} extra={{ date: todayISO(), onAdded: (id) => nav(`/session/${id}`) }} />
    <Sheet open={open} onClose={onClose} title="Séance en plus">
      <p className="text-[14px] text-muted mb-3 leading-snug">Une séance de plus aujourd'hui. Elle compte dans tes stats, mais ne décale pas ton planning.</p>
      <div className="flex flex-col gap-2">
        {plan.templates.filter((t) => sports.includes(sportOf(t))).map((t) => (
          <button key={t.id} className="tap flex items-center gap-3 bg-surface2 rounded-[18px] p-2.5 text-left min-h-[64px]" onClick={() => go({ templateId: t.id })}>
            <TemplateCover t={t} size={48} />
            <div className="min-w-0 flex-1"><div className="font-bold truncate">{t.name}</div><div className="text-[13px] text-muted truncate">{templateMeta(t, program)}</div></div>
          </button>
        ))}
        {sports.includes('muscu') && <button className="tap flex items-center gap-3 bg-surface2 rounded-[18px] px-4 text-left min-h-[56px]" onClick={() => go('vide')}><span style={{ color: MUSCU }}><Icon name="plus" size={20} strokeWidth={2.4} /></span><span className="font-bold">Séance vide</span><span className="text-[13px] text-muted">J'ajoute mes exercices</span></button>}
        <ExtraRunOptions onBuild={() => { onClose(); setRunOpen(true) }} onFree={() => go('course')} />
      </div>
    </Sheet>
    </>
  )
}
