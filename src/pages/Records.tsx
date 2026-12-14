// Page « Records » : meilleurs chronos (3 km → marathon) et records de musculation (1RM, 3RM, 5RM, 10RM, 1RM estimé)
// sur les mouvements choisis. Ouverte depuis le profil, ou depuis la fiche client du coach (lecture seule).
import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { exerciseOf } from '@/engine/exercises'
import { isLibre } from '@/engine/libre'
import { RECORD_DISTANCES, RECORD_KM, RECORD_LABEL, REP_TARGETS, liftsOf, type LiftEntry, type LiftRecords, type RecordDistance, type RunBest, type RunRecordLine } from '@/engine/records'
import { parseDuration } from '@/engine/runs'
import { addDays, fmtKm, fmtPace, fmtTime, prettyDate, shortDate, todayISO } from '@/engine/utils'
import {
  addCustomExercise, currentUser, customExercisesOf, deleteManualRecord, liftRecordsOf, manualRecordsOf, programOf, questionnaireOf, recordSettingsOf, runRecordsOf,
  saveManualRecord, setRecordLifts, useDB,
} from '@/lib/store'
import { Button, Card, Chip, EmptyState, Icon, ink, Page, Segmented, Sheet, Toggle, toast } from '@/ui/kit'
import { ExercisePicker } from '@/ui/parts'

const MUSCU = 'var(--muscu)'
const COURSE = 'var(--course)'
const GOLD = 'var(--warn)'
const input = 'w-full h-12 rounded-[14px] bg-surface2 px-4 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[17px] font-semibold num'
const num = (s: string) => Number(s.replace(',', '.'))
/** Un record de moins de 14 jours est signalé « Nouveau ». */
const isNew = (date: string, today: string) => date >= addDays(today, -13)
const axis = { fill: 'var(--muted)', fontSize: 11, fontWeight: 500 }

type Tab = 'course' | 'muscu'

export default function RecordsPage() {
  const { id } = useParams()
  const db = useDB()
  const me = currentUser(db)!
  const clientId = id ?? me.id
  const who = id && id !== me.id ? db.profiles.find((p) => p.id === id)?.firstName : undefined
  return (
    <Page title="Records" subtitle={who ? `Records de ${who}` : 'Tes meilleures performances'} back tabbed={false}>
      <RecordsView clientId={clientId} canEdit={clientId === me.id} />
    </Page>
  )
}

export function RecordsView({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const db = useDB()
  const program = programOf(db, clientId)
  const [tab, setTab] = useState<Tab>(program?.type === 'muscu' ? 'muscu' : 'course')
  return (
    <div>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'course', label: 'Course' }, { value: 'muscu', label: 'Musculation' }]} />
      <div className="mt-4">{tab === 'course' ? <RunTab clientId={clientId} canEdit={canEdit} /> : <LiftTab clientId={clientId} canEdit={canEdit} />}</div>
    </div>
  )
}

// ------------------------------------------------------------------ course

const howLabel = (b: RunBest) =>
  b.how === 'manuel' ? (b.official ? 'Course officielle' : 'Saisi à la main')
    : b.how === 'troncon' ? `Pendant une sortie de ${fmtKm(b.ofKm ?? 0)} km`
      : b.runId ? 'Sortie de la montre' : 'Sortie enregistrée'

function RunTab({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const db = useDB()
  const today = todayISO()
  const lines = useMemo(() => runRecordsOf(db, clientId), [db, clientId])
  const [adding, setAdding] = useState<RecordDistance | null>(null)
  const [open, setOpen] = useState<RecordDistance | null>(null)
  const line = lines.find((l) => l.distance === open)
  return (
    <div>
      <div className="flex flex-col gap-2.5">
        {lines.map((l) => <RunCard key={l.distance} line={l} today={today} onOpen={() => (l.best ? setOpen(l.distance) : canEdit && setAdding(l.distance))} canEdit={canEdit} />)}
      </div>
      <p className="text-[12.5px] text-muted mt-3 px-1 leading-snug">MIND cherche tes meilleurs temps dans toutes tes sorties, y compris un 5 km au milieu d'une sortie plus longue (kilomètres de la montre). Un chrono d'avant MIND ou de compétition ? Ajoute-le à la main.</p>
      {canEdit && <div className="mt-3"><Button full color={COURSE} onClick={() => setAdding('5k')}><Icon name="plus" size={18} /> Ajouter un chrono</Button></div>}
      <RunHistorySheet line={line} onClose={() => setOpen(null)} canEdit={canEdit} />
      {canEdit && <RunEntrySheet open={!!adding} initial={adding ?? '5k'} onClose={() => setAdding(null)} clientId={clientId} />}
    </div>
  )
}

function RunCard({ line, today, onOpen, canEdit }: { line: RunRecordLine; today: string; onOpen: () => void; canEdit: boolean }) {
  const b = line.best
  return (
    <Card className="p-4 flex items-center gap-3.5" onClick={b || canEdit ? onOpen : undefined}>
      <div className="w-12 h-12 rounded-[14px] flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${b ? GOLD : 'var(--faint)'} 18%, transparent)`, color: b ? GOLD : 'var(--faint)' }}><Icon name="trophy" size={22} /></div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2"><span className="font-bold text-[16px]">{RECORD_LABEL[line.distance]}</span>
          {b && isNew(b.date, today) && <span className="text-[11px] font-bold rounded-full px-2 py-0.5 ink" style={{ background: `color-mix(in srgb, ${GOLD} 20%, transparent)`, ...ink(GOLD) }}>Nouveau</span>}</div>
        <div className="text-[13px] text-muted truncate">{b ? `${shortDate(b.date)} · ${howLabel(b)}` : canEdit ? 'Touche pour ajouter un chrono' : 'Pas encore de chrono'}</div>
      </div>
      {b && <div className="text-right shrink-0"><div className="text-[21px] font-extrabold tracking-tight num leading-tight">{fmtTime(b.seconds)}</div><div className="text-[12px] text-muted num">{fmtPace(b.seconds / RECORD_KM[line.distance])} /km</div></div>}
    </Card>
  )
}

function RunHistorySheet({ line, onClose, canEdit }: { line?: RunRecordLine; onClose: () => void; canEdit: boolean }) {
  const list = line ? [...line.history].reverse() : []
  return (
    <Sheet open={!!line} onClose={onClose} title={line ? `Record · ${RECORD_LABEL[line.distance]}` : ''}>
      {line && (
        <div className="flex flex-col gap-2">
          <div className="text-[13px] text-muted mb-1">Chaque ligne a battu la précédente.</div>
          {list.map((b, i) => (
            <div key={`${b.date}-${b.seconds}-${i}`} className="flex items-center gap-3 bg-surface2 rounded-[16px] p-3">
              <div className="flex-1 min-w-0">
                <div className="font-semibold num">{fmtTime(b.seconds)} <span className="text-muted font-medium text-[13px]">· {fmtPace(b.seconds / RECORD_KM[line.distance])} /km</span></div>
                <div className="text-[12.5px] text-muted first-letter:uppercase">{prettyDate(b.date)} · {howLabel(b)}</div>
              </div>
              {i === 0 && <Icon name="trophy" size={18} color={GOLD} />}
              {canEdit && b.manualId && <button aria-label="Supprimer ce chrono" className="tap hit text-muted" onClick={() => { deleteManualRecord(b.manualId!); toast('Chrono supprimé') }}><Icon name="trash" size={18} /></button>}
            </div>
          ))}
        </div>
      )}
    </Sheet>
  )
}

function RunEntrySheet({ open, initial, onClose, clientId }: { open: boolean; initial: RecordDistance; onClose: () => void; clientId: string }) {
  const today = todayISO()
  const [dist, setDist] = useState<RecordDistance | null>(null)
  const [time, setTime] = useState('')
  const [date, setDate] = useState(today)
  const [official, setOfficial] = useState(false)
  const d = dist ?? initial
  const close = () => { setDist(null); setTime(''); setDate(today); setOfficial(false); onClose() }
  const seconds = parseDuration(time)
  const save = () => {
    if (!seconds || seconds / RECORD_KM[d] < 150 || seconds / RECORD_KM[d] > 1200) { toast('Vérifie le temps : par exemple 24:30 ou 1:52:10.'); return }
    if (!date || date > today) { toast('Choisis une date passée.'); return }
    saveManualRecord({ clientId, sport: 'course', date, distance: d, seconds, ...(official ? { official: true } : {}) })
    toast('Chrono enregistré'); close()
  }
  return (
    <Sheet open={open} onClose={close} title="Ajouter un chrono">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">{RECORD_DISTANCES.map((x) => <Chip key={x.id} active={d === x.id} color={COURSE} onClick={() => setDist(x.id)}>{x.label}</Chip>)}</div>
        <label className="text-[13.5px] text-muted font-medium">Temps (min:s ou h:min:s)
          <input className={input + ' mt-1.5'} inputMode="numeric" autoFocus placeholder={d === 'marathon' ? '3:45:00' : d === 'semi' ? '1:45:00' : d === '10k' ? '48:30' : d === '5k' ? '23:40' : '13:30'} value={time} onChange={(e) => setTime(e.target.value.replace(/[^\d:]/g, '').slice(0, 8))} /></label>
        {seconds && <div className="text-[13px] text-muted -mt-1 px-1 num">Allure {fmtPace(seconds / RECORD_KM[d])} /km</div>}
        <label className="text-[13.5px] text-muted font-medium">Date
          <input type="date" className={input + ' mt-1.5'} max={today} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <div className="flex items-center gap-3 bg-surface2 rounded-[14px] px-4 min-h-[52px]">
          <div className="flex-1"><div className="font-semibold">Course officielle</div><div className="text-[12.5px] text-muted">Chrono de compétition, avec dossard</div></div>
          <Toggle checked={official} onChange={() => setOfficial(!official)} label="Course officielle" />
        </div>
        <Button full color={COURSE} disabled={!time} onClick={save}>Enregistrer</Button>
      </div>
    </Sheet>
  )
}

// ------------------------------------------------------------------ musculation

function LiftTab({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const db = useDB()
  const today = todayISO()
  const lifts = liftsOf(recordSettingsOf(db, clientId))
  const recs = useMemo(() => lifts.map((id) => liftRecordsOf(db, clientId, id)), [db, clientId, lifts.join('|')])
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [choosing, setChoosing] = useState(false)
  const rec = recs.find((r) => r.exerciseId === open)
  return (
    <div>
      {lifts.length === 0 ? (
        <EmptyState icon="trophy" color={MUSCU} title="Aucun mouvement suivi" text={canEdit ? 'Choisis les mouvements dont tu veux suivre les records : développé couché, squat, soulevé de terre…' : 'Aucun mouvement suivi pour le moment.'} />
      ) : (
        <div className="flex flex-col gap-2.5">{recs.map((r) => <LiftCard key={r.exerciseId} rec={r} today={today} onOpen={() => setOpen(r.exerciseId)} />)}</div>
      )}
      <p className="text-[12.5px] text-muted mt-3 px-1 leading-snug">Le 1RM estimé (formule d'Epley) vient de ta meilleure série de 1 à 12 répétitions : pas besoin de tester ton max. Touche un mouvement pour voir le détail (1RM, 3RM, 5RM, 10RM). Tout se remplit depuis ton carnet.</p>
      {canEdit && (
        <div className="flex flex-col gap-2 mt-3">
          {lifts.length > 0 && <Button full color={MUSCU} onClick={() => setAdding(lifts[0])}><Icon name="plus" size={18} /> Ajouter une perf</Button>}
          <Button full variant="tinted" color={MUSCU} onClick={() => setChoosing(true)}><Icon name="edit" size={18} /> Choisir mes mouvements</Button>
        </div>
      )}
      <LiftDetailSheet rec={rec} clientId={clientId} canEdit={canEdit} onClose={() => setOpen(null)} onAdd={(id) => { setOpen(null); setAdding(id) }} />
      {canEdit && <LiftEntrySheet open={!!adding} initial={adding ?? lifts[0]} lifts={lifts} clientId={clientId} onClose={() => setAdding(null)} />}
      {canEdit && <LiftChooser open={choosing} onClose={() => setChoosing(false)} clientId={clientId} lifts={lifts} />}
    </div>
  )
}

function LiftCard({ rec, today, onOpen }: { rec: LiftRecords; today: string; onOpen: () => void }) {
  const fresh = REP_TARGETS.some((n) => rec.rm[n] && isNew(rec.rm[n]!.date, today)) || (!!rec.e1rm && isNew(rec.e1rm.entry.date, today))
  return (
    <Card className="p-4" onClick={onOpen}>
      <div className="flex items-center gap-2 mb-2.5">
        <div className="font-bold text-[16px] flex-1 min-w-0 truncate">{exerciseOf(rec.exerciseId).name}</div>
        {fresh && <span className="text-[11px] font-bold rounded-full px-2 py-0.5 ink" style={{ background: `color-mix(in srgb, ${GOLD} 20%, transparent)`, ...ink(GOLD) }}>Nouveau</span>}
        <Icon name="chevron" size={16} color="var(--faint)" />
      </div>
      {rec.e1rm ? (
        <div className="grid grid-cols-2 gap-1.5">
          <div className="bg-surface2 rounded-[12px] py-2 text-center">
            <div className="text-[11px] font-bold text-muted">1RM estimé</div>
            <div className="text-[19px] font-extrabold num leading-tight" style={{ color: MUSCU }}>{fmtKm(rec.e1rm.value)} kg</div>
          </div>
          <div className="bg-surface2 rounded-[12px] py-2 text-center">
            <div className="text-[11px] font-bold text-muted">Meilleure série · {shortDate(rec.e1rm.entry.date)}</div>
            <div className="text-[19px] font-extrabold num leading-tight">{fmtKm(rec.e1rm.entry.kg)} × {rec.e1rm.entry.reps}</div>
          </div>
        </div>
      ) : <div className="text-[13px] text-muted">Pas encore de série enregistrée</div>}
    </Card>
  )
}

const entryLabel = (e: LiftEntry) => `${fmtKm(e.kg)} kg × ${e.reps} · ${shortDate(e.date)}${e.manualId ? ' · saisi' : ''}`

function LiftDetailSheet({ rec, clientId, canEdit, onClose, onAdd }: { rec?: LiftRecords; clientId: string; canEdit: boolean; onClose: () => void; onAdd: (id: string) => void }) {
  const db = useDB()
  const manual = rec ? manualRecordsOf(db, clientId).filter((m) => m.sport === 'muscu' && m.exerciseId === rec.exerciseId).sort((a, b) => b.date.localeCompare(a.date)) : []
  const data = rec ? rec.history.map((h) => ({ name: shortDate(h.date), e1: h.e1 })) : []
  return (
    <Sheet open={!!rec} onClose={onClose} title={rec ? exerciseOf(rec.exerciseId).name : ''} tall>
      {rec && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            {REP_TARGETS.map((n) => (
              <div key={n} className="flex items-center gap-3 bg-surface2 rounded-[14px] px-3.5 py-2.5">
                <span className="font-bold w-12">{n}RM</span>
                <span className="flex-1 text-[13px] text-muted">{rec.rm[n] ? entryLabel(rec.rm[n]!) : 'Pas encore de série'}</span>
                <span className="font-extrabold num text-[17px]">{rec.rm[n] ? `${fmtKm(rec.rm[n]!.kg)} kg` : '—'}</span>
              </div>
            ))}
          </div>
          {data.length > 1 && (
            <Card className="p-3 pb-2">
              <div className="text-[13px] text-muted font-semibold mb-2 px-1">1RM estimé · meilleure série du jour</div>
              <div style={{ height: 150 }}>
                <ResponsiveContainer>
                  <LineChart data={data} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="var(--sep)" strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="name" tick={axis} axisLine={false} tickLine={false} />
                    <YAxis tick={axis} axisLine={false} tickLine={false} domain={['dataMin - 5', 'dataMax + 5']} tickFormatter={(v) => String(Math.round(Number(v)))} />
                    <Tooltip formatter={(v) => [`${fmtKm(Number(v))} kg`, '1RM estimé']} contentStyle={{ borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--sep)' }} />
                    <Line type="monotone" dataKey="e1" stroke={MUSCU} strokeWidth={3} dot={{ r: 3, strokeWidth: 2, stroke: 'var(--surface)', fill: MUSCU }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}
          {manual.length > 0 && (<>
            <div className="text-[13px] text-muted font-medium px-1 mt-1">Saisies à la main</div>
            {manual.map((m) => (
              <div key={m.id} className="flex items-center gap-3 bg-surface2 rounded-[14px] px-3.5 py-2.5">
                <span className="flex-1 num">{fmtKm(m.kg!)} kg × {m.reps} <span className="text-[13px] text-muted">· {shortDate(m.date)}</span></span>
                {canEdit && <button aria-label="Supprimer cette perf" className="tap hit text-muted" onClick={() => { deleteManualRecord(m.id); toast('Perf supprimée') }}><Icon name="trash" size={18} /></button>}
              </div>
            ))}
          </>)}
          {canEdit && <Button full variant="tinted" color={MUSCU} onClick={() => onAdd(rec.exerciseId)}><Icon name="plus" size={18} /> Ajouter une perf</Button>}
        </div>
      )}
    </Sheet>
  )
}

function LiftEntrySheet({ open, initial, lifts, clientId, onClose }: { open: boolean; initial: string; lifts: string[]; clientId: string; onClose: () => void }) {
  const today = todayISO()
  const [ex, setEx] = useState<string | null>(null)
  const [kg, setKg] = useState('')
  const [reps, setReps] = useState('1')
  const [date, setDate] = useState(today)
  const e = ex ?? initial
  const close = () => { setEx(null); setKg(''); setReps('1'); setDate(today); onClose() }
  const save = () => {
    const k = num(kg), r = Math.round(num(reps))
    if (!(k > 0 && k <= 500) || !(r >= 1 && r <= 30)) { toast('Vérifie la charge (kg) et les répétitions (1 à 30).'); return }
    if (!date || date > today) { toast('Choisis une date passée.'); return }
    saveManualRecord({ clientId, sport: 'muscu', date, exerciseId: e, kg: k, reps: r })
    toast('Perf enregistrée'); close()
  }
  return (
    <Sheet open={open} onClose={close} title="Ajouter une perf">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">{lifts.map((id) => <Chip key={id} active={e === id} color={MUSCU} onClick={() => setEx(id)}>{exerciseOf(id).name}</Chip>)}</div>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="text-[13.5px] text-muted font-medium">Charge (kg)
            <input className={input + ' mt-1.5'} inputMode="decimal" autoFocus placeholder="100" value={kg} onChange={(x) => setKg(x.target.value.replace(/[^\d,.]/g, '').slice(0, 5))} /></label>
          <label className="text-[13.5px] text-muted font-medium">Répétitions
            <input className={input + ' mt-1.5'} inputMode="numeric" placeholder="1" value={reps} onChange={(x) => setReps(x.target.value.replace(/\D/g, '').slice(0, 2))} /></label>
        </div>
        <label className="text-[13.5px] text-muted font-medium">Date
          <input type="date" className={input + ' mt-1.5'} max={today} value={date} onChange={(x) => setDate(x.target.value)} /></label>
        <p className="text-[12.5px] text-muted leading-snug px-1">Une série à 1 répétition est ton vrai 1RM. Avec plus de répétitions, elle compte pour les 3RM, 5RM, 10RM et pour le 1RM estimé.</p>
        <Button full color={MUSCU} disabled={!kg} onClick={save}>Enregistrer</Button>
      </div>
    </Sheet>
  )
}

function LiftChooser({ open, onClose, clientId, lifts }: { open: boolean; onClose: () => void; clientId: string; lifts: string[] }) {
  const db = useDB()
  const q = questionnaireOf(db, clientId)
  const program = programOf(db, clientId)
  const [picking, setPicking] = useState(false)
  const move = (i: number, dir: -1 | 1) => {
    const next = [...lifts]; const j = i + dir
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    setRecordLifts(clientId, next)
  }
  return (<>
    <Sheet open={open && !picking} onClose={onClose} title="Mouvements suivis">
      <div className="flex flex-col gap-2">
        {lifts.map((id, i) => (
          <div key={id} className="flex items-center gap-2 bg-surface2 rounded-[14px] pl-3.5 pr-1.5 min-h-[52px]">
            <span className="flex-1 font-semibold min-w-0 truncate">{exerciseOf(id).name}</span>
            <button aria-label="Monter" disabled={i === 0} className="tap hit w-9 h-9 flex items-center justify-center text-muted disabled:opacity-30" onClick={() => move(i, -1)}><span style={{ display: 'inline-flex', transform: 'rotate(-90deg)' }}><Icon name="chevron" size={18} /></span></button>
            <button aria-label="Descendre" disabled={i === lifts.length - 1} className="tap hit w-9 h-9 flex items-center justify-center text-muted disabled:opacity-30" onClick={() => move(i, 1)}><span style={{ display: 'inline-flex', transform: 'rotate(90deg)' }}><Icon name="chevron" size={18} /></span></button>
            <button aria-label={`Retirer ${exerciseOf(id).name}`} className="tap hit w-9 h-9 flex items-center justify-center" style={{ color: 'var(--bad)' }} onClick={() => setRecordLifts(clientId, lifts.filter((x) => x !== id))}><Icon name="x" size={18} /></button>
          </div>
        ))}
        {lifts.length === 0 && <p className="text-muted text-center py-3">Aucun mouvement suivi.</p>}
        <Button full variant="tinted" color={MUSCU} onClick={() => setPicking(true)}><Icon name="plus" size={18} /> Ajouter un mouvement</Button>
        <p className="text-[12.5px] text-muted px-1">Retirer un mouvement ne supprime rien : ses séries restent dans ton carnet.</p>
      </div>
    </Sheet>
    <ExercisePicker open={picking} onClose={() => setPicking(false)} title="Suivre un mouvement" injuries={[]} warn={q?.injuries ?? []}
      customs={customExercisesOf(db, clientId)}
      onCreateCustom={program && isLibre(program) ? (name, muscle) => addCustomExercise(program.id, name, muscle) : undefined}
      onPick={(id) => { if (!lifts.includes(id)) setRecordLifts(clientId, [...lifts, id]); setPicking(false) }} />
  </>)
}
