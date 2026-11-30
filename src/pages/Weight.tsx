// Page « Poids » : pesées (raccourci iPhone depuis Apple Santé, ou saisie), tendance sur 7 jours, graphique. Ouverte depuis le profil,
// l'accueil (carte) ou la fiche client du coach.
import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDelta, fmtKg, series, summarize, weightsOf } from '@/engine/weight'
import { addDays, prettyDate, shortDate, todayISO } from '@/engine/utils'
import { currentUser, deleteWeight, useDB } from '@/lib/store'
import { REMOTE } from '@/lib/supabase'
import { Button, Card, EmptyState, Icon, Page, Segmented, StatTile } from '@/ui/kit'
import { ShortcutSheet, WEIGHT, WeightEntrySheet } from '@/ui/weight'

type Period = '30' | '90' | '365'
const axis = { fill: 'var(--muted)', fontSize: 11, fontWeight: 500 }

export default function WeightPage() {
  const { id } = useParams()
  const db = useDB()
  const me = currentUser(db)!
  const clientId = id ?? me.id
  const who = id && id !== me.id ? db.profiles.find((p) => p.id === id)?.firstName : undefined
  return (
    <Page title="Poids" subtitle={who ? `Pesées de ${who}` : 'Tes pesées'} back tabbed={false}>
      <WeightView clientId={clientId} canEdit={clientId === me.id} />
    </Page>
  )
}

export function WeightView({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const db = useDB()
  const today = todayISO()
  const [period, setPeriod] = useState<Period>('30')
  const [entry, setEntry] = useState(false)
  const [shortcut, setShortcut] = useState(false)
  const list = useMemo(() => weightsOf(db.weights, clientId), [db.weights, clientId])
  const s = summarize(list, today)
  const data = useMemo(() => series(list, addDays(today, -(Number(period) - 1)), today).map((p) => ({ ...p, name: shortDate(p.date) })), [list, period, today])

  const actions = canEdit && (
    <div className="flex gap-2 mt-3">
      <Button full color={WEIGHT} onClick={() => setEntry(true)}><Icon name="plus" size={18} /> Ajouter une pesée</Button>
      {REMOTE && <Button full variant="tinted" color={WEIGHT} onClick={() => setShortcut(true)}><Icon name="bolt" size={18} /> Balance auto</Button>}
    </div>
  )
  const sheets = canEdit && (<>
    <WeightEntrySheet open={entry} onClose={() => setEntry(false)} clientId={clientId} last={s.last?.kg} />
    <ShortcutSheet open={shortcut} onClose={() => setShortcut(false)} />
  </>)

  if (!list.length) {
    return (<>
      <EmptyState icon="scale" color={WEIGHT} title="Pas encore de pesée"
        text={canEdit ? 'Ajoute ta pesée du jour, ou relie ta balance : chaque matin, ton poids arrivera tout seul depuis Apple Santé.' : 'Aucune pesée pour le moment.'} />
      {actions}{sheets}
    </>)
  }

  const vals = data.flatMap((d) => [d.kg, d.avg]).filter((v): v is number => v !== undefined)
  const lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals) + 0.5)
  const recent = [...list].reverse().slice(0, 14)

  return (
    <div>
      <Card className="p-4">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: WEIGHT }}><Icon name="scale" size={16} />Dernière pesée</div>
        <div className="text-[36px] font-extrabold tracking-tight num leading-[1.05] mt-1">{fmtKg(s.last!.kg)}</div>
        <div className="text-[13px] text-muted mt-0.5 first-letter:uppercase">{s.last!.date === today ? 'aujourd\'hui' : prettyDate(s.last!.date)}{s.last!.fatPct ? ` · masse grasse ${String(s.last!.fatPct).replace('.', ',')} %` : ''}{s.last!.source === 'sante' ? ' · Apple Santé' : ''}</div>
      </Card>
      <div className="grid grid-cols-3 gap-2 mt-3">
        <StatTile label="Moy. 7 jours" value={s.trend !== undefined ? fmtKg(s.trend).replace(' kg', '') : '—'} sub={s.trend === undefined ? '3 pesées min.' : `kg · ${s.count7} pesée${s.count7 > 1 ? 's' : ''}`} />
        <StatTile label="Sur 7 jours" value={s.delta7 !== undefined ? fmtDelta(s.delta7).replace(' kg', '') : '—'} sub="kg" />
        <StatTile label="Sur 30 jours" value={s.delta30 !== undefined ? fmtDelta(s.delta30).replace(' kg', '') : '—'} sub="kg" />
      </div>
      {actions}

      <Card className="p-4 pb-3 mt-3">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="text-[14px] font-semibold text-muted">Évolution</div>
          <div className="w-[190px]"><Segmented value={period} onChange={setPeriod} options={[{ value: '30', label: '30 j' }, { value: '90', label: '90 j' }, { value: '365', label: '1 an' }]} /></div>
        </div>
        <div style={{ height: 200 }} role="img" aria-label="Évolution du poids">
          <ResponsiveContainer>
            <ComposedChart data={data} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
              <CartesianGrid stroke="var(--sep)" strokeDasharray="3 5" vertical={false} />
              <XAxis dataKey="name" tick={axis} axisLine={false} tickLine={false} interval={period === '30' ? 6 : period === '90' ? 20 : 60} />
              <YAxis domain={[lo, hi]} allowDecimals={false} tick={axis} axisLine={false} tickLine={false} />
              <Tooltip cursor={{ stroke: 'var(--sep)' }} content={({ active, payload }) => {
                const p = active && payload?.[0]?.payload as { date: string; kg?: number; avg?: number } | undefined
                if (!p) return null
                return <div className="glass-strong rounded-[14px] px-3 py-2 border border-sep text-[13px] font-semibold num" style={{ boxShadow: 'var(--shadow-float)' }}>
                  <div className="text-muted font-medium first-letter:uppercase">{prettyDate(p.date)}</div>
                  <div>{p.kg !== undefined ? fmtKg(p.kg) : 'pas de pesée'}{p.avg !== undefined && <span className="text-muted font-medium"> · moy. 7 j {fmtKg(p.avg)}</span>}</div>
                </div>
              }} />
              <Scatter dataKey="kg" fill={WEIGHT} fillOpacity={0.45} shape={(props: { cx?: number; cy?: number; payload?: { kg?: number } }) => props.payload?.kg === undefined || props.cx === undefined || props.cy === undefined ? <g /> : <circle cx={props.cx} cy={props.cy} r={period === '365' ? 2 : 3.2} fill={WEIGHT} fillOpacity={0.45} />} isAnimationActive={false} />
              <Line type="monotone" dataKey="avg" stroke={WEIGHT} strokeWidth={2.6} dot={false} connectNulls isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="flex items-center gap-3 text-[11.5px] text-muted px-1 mt-1">
          <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: WEIGHT, opacity: 0.5 }} />pesée</span>
          <span className="flex items-center gap-1.5"><span className="w-4 h-[3px] rounded-full" style={{ background: WEIGHT }} />moyenne sur 7 jours (ta vraie tendance)</span>
        </div>
      </Card>

      <div className="t-over text-muted mt-5 mb-2 px-1">Dernières pesées</div>
      <Card className="divide-y divide-sep">
        {recent.map((w) => (
          <div key={w.id} className="flex items-center gap-3 px-4 py-3">
            <div className="flex-1 min-w-0"><div className="font-semibold num">{fmtKg(w.kg)}{w.fatPct ? <span className="text-muted font-medium"> · {String(w.fatPct).replace('.', ',')} %</span> : null}</div>
              <div className="text-[12.5px] text-muted first-letter:uppercase">{prettyDate(w.date)} · {w.source === 'sante' ? 'Apple Santé' : 'saisie'}</div></div>
            {canEdit && <button aria-label="Supprimer cette pesée" className="w-9 h-9 rounded-full flex items-center justify-center text-muted active:bg-surface2" onClick={() => deleteWeight(w.id)}><Icon name="trash" size={18} /></button>}
          </div>
        ))}
      </Card>
      {sheets}
    </div>
  )
}
