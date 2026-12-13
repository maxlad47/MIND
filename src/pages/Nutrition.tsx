// Page « Diète » : journal du jour (repas, totaux, ajout, « refaire »), objectifs (proposition de MIND ou calculateur classique,
// objectif, calories variables, chiffres du client), recettes. Ouverte depuis l'accueil, le profil ou la fiche client du coach.
import { useEffect, useMemo, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import {
  EQUATIONS, GOALS, MEALS, NAP_LEVELS, SPEND_CAP, defaultRate, macrosFor, proposedMacros, recipeFood, scale, spendMode, totalOf,
  type FoodEntry, type Goal, type Meal, type Recipe,
} from '@/engine/nutrition'
import { addDays, prettyDate, todayISO, uid } from '@/engine/utils'
import { hasWatchData, targetFor } from '@/lib/nutrition'
import {
  addFoodEntries, copyMeal, currentUser, linkOf, questionnaireOf, deleteRecipe, nutritionDayOf, removeFoodEntry, saveCustomFood, saveRecipe, setNutritionSettings, updateFoodEntry, useDB,
} from '@/lib/store'
import { Button, Card, Chip, Icon, Page, Segmented, Sheet, Toggle, toast } from '@/ui/kit'
import { CookBadge, DIET, DishBadge, DishSheet, FoodPicker, MACRO_COLORS, MacroSummary, QuantitySheet, SuggestionCard, fmtKcal, type PickedFood } from '@/ui/nutrition'

type Tab = 'journal' | 'objectifs' | 'recettes'
const input = 'w-full h-11 rounded-[12px] bg-surface2 px-3 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[16px] num'
const toNum = (s: string) => { const n = Number(s.replace(',', '.')); return Number.isFinite(n) && s.trim() !== '' ? n : undefined }

export default function NutritionPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const db = useDB()
  const me = currentUser(db)!
  const clientId = id ?? me.id
  const canEdit = clientId === me.id
  const who = !canEdit ? db.profiles.find((p) => p.id === clientId)?.firstName : undefined
  const [tab, setTab] = useState<Tab>(params.get('onglet') === 'objectifs' ? 'objectifs' : params.get('onglet') === 'recettes' ? 'recettes' : 'journal')
  return (
    <Page title="Diète" subtitle={who ? `Journal de ${who}` : undefined} back tabbed={false}>
      <div className="mb-4"><Segmented value={tab} onChange={setTab} options={[{ value: 'journal', label: 'Journal' }, { value: 'objectifs', label: 'Objectifs' }, { value: 'recettes', label: 'Recettes' }]} /></div>
      {tab === 'journal' && <Journal clientId={clientId} canEdit={canEdit} autoAdd={params.get('ajout') === '1'} />}
      {tab === 'objectifs' && <Goals clientId={clientId} canEdit={canEdit} />}
      {tab === 'recettes' && <Recipes clientId={clientId} canEdit={canEdit} />}
    </Page>
  )
}

// ------------------------------------------------------------------ journal

function Journal({ clientId, canEdit, autoAdd }: { clientId: string; canEdit: boolean; autoAdd: boolean }) {
  const db = useDB()
  const today = todayISO()
  const [date, setDate] = useState(today)
  const [picker, setPicker] = useState<{ meal?: Meal } | null>(autoAdd && canEdit ? {} : null)
  const [picked, setPicked] = useState<{ food: PickedFood; meal?: Meal } | null>(null)
  const [editing, setEditing] = useState<FoodEntry | null>(null)
  /** Plat entier : nouveau (`meal`), repris d'un plat gardé (`food`) ou déjà noté (`entry`). */
  const [dish, setDish] = useState<{ meal?: Meal; food?: PickedFood; entry?: FoodEntry } | null>(null)
  const day =nutritionDayOf(db, clientId, date)
  const entries = day?.entries ?? []
  const t = targetFor(db, clientId, date, today)
  const eaten = totalOf(entries)
  const yesterday = nutritionDayOf(db, clientId, addDays(date, -1))

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <button className="hit w-10 h-10 rounded-full flex items-center justify-center bg-surface2" aria-label="Jour précédent" onClick={() => setDate(addDays(date, -1))}><Icon name="back" size={18} /></button>
        <div className="text-center"><div className="font-bold first-letter:uppercase">{date === today ? 'Aujourd\'hui' : date === addDays(today, -1) ? 'Hier' : prettyDate(date)}</div>
          {t.target && t.plan?.train !== undefined && <div className="text-[12px] text-muted">{t.trainingDay ? 'jour d\'entraînement' : 'jour de repos'}</div>}</div>
        <button className="hit w-10 h-10 rounded-full flex items-center justify-center bg-surface2 disabled:opacity-30" aria-label="Jour suivant" disabled={date >= today} onClick={() => setDate(addDays(date, 1))}><Icon name="chevron" size={18} /></button>
      </div>
      {canEdit && date === today && <SuggestionCard clientId={clientId} />}
      {!t.target && t.missing.length > 0 && (
        <Card className="p-4 mb-3"><div className="font-semibold">Il manque {t.missing.join(', ')}</div><div className="text-[13.5px] text-muted">Complète-les dans l'onglet Objectifs pour que MIND calcule tes besoins.</div></Card>
      )}
      <MacroSummary eaten={eaten} target={t.target} trainingDay={t.plan?.train !== undefined ? t.trainingDay : undefined}
        label={t.spend ? 'Selon ta dépense' : undefined}
        note={t.spend ? (t.spend.bonus > 0 ? `+${t.spend.bonus} kcal : journée plus active que d'habitude` : date === today ? 'Monte au fil de la journée si tu bouges plus que d\'habitude.' : undefined) : undefined} />

      {MEALS.map((m) => {
        const list = entries.filter((e) => e.meal === m.id)
        const tot = totalOf(list)
        const prev = yesterday?.entries.some((e) => e.meal === m.id)
        return (
          <div key={m.id} className="mt-4">
            <div className="flex items-center justify-between px-1 mb-1.5">
              <div className="t-over text-muted">{m.label}</div>
              <div className="text-[13px] font-semibold num text-muted">{list.length ? fmtKcal(tot.kcal) : ''}</div>
            </div>
            <Card className="divide-y divide-sep overflow-hidden">
              {list.map((e) => (
                <button key={e.id} className="w-full text-left flex items-center gap-3 px-3.5 py-3 active:bg-surface2 disabled:active:bg-transparent" disabled={!canEdit} onClick={() => (e.dish ? setDish({ entry: e }) : setEditing(e))}>
                  <div className="flex-1 min-w-0"><div className="font-semibold leading-snug truncate">{e.dish ? <DishBadge /> : <CookBadge name={e.name} />}{e.name}</div>
                    <div className="text-[12.5px] text-muted num">{e.dish ? `Plat entier · P ${Math.round(e.per100.p)} · G ${Math.round(e.per100.c)} · L ${Math.round(e.per100.f)}` : <>{e.portions ?`${String(e.portions).replace('.', ',')} portion${e.portions > 1 ? 's' : ''} · ` : ''}{Math.round(e.grams)} g · P {Math.round(scale(e.per100, e.grams).p)} · G {Math.round(scale(e.per100, e.grams).c)} · L {Math.round(scale(e.per100, e.grams).f)}</>}</div></div>
                  <div className="font-bold num shrink-0">{Math.round(scale(e.per100, e.grams).kcal)}</div>
                </button>
              ))}
              {canEdit && (
                <div className="flex">
                  <button className="flex-1 flex items-center justify-center gap-1.5 py-3 font-semibold active:bg-surface2" style={{ color: DIET }} onClick={() => setPicker({ meal: m.id })}><Icon name="plus" size={17} />Ajouter</button>
                  {prev && !list.length && <button className="flex-1 flex items-center justify-center gap-1.5 py-3 font-semibold text-muted active:bg-surface2 border-l border-sep" onClick={() => { const n = copyMeal(clientId, addDays(date, -1), date, m.id); toast(`${n} aliment${n > 1 ? 's' : ''} recopié${n > 1 ? 's' : ''}`) }}><Icon name="undo" size={16} />Comme hier</button>}
                </div>
              )}
              {!canEdit && !list.length && <div className="px-3.5 py-3 text-[14px] text-muted">Rien de noté</div>}
            </Card>
          </div>
        )
      })}

      {canEdit && <>
        <FoodPicker open={!!picker} onClose={() => setPicker(null)} clientId={clientId}
          onPick={(food) => { if (food.dish) setDish({ food, meal: picker?.meal }); else setPicked({ food, meal: picker?.meal }); setPicker(null) }}
          onDish={() => { setDish({ meal: picker?.meal }); setPicker(null) }} />
        <DishSheet open={!!dish} onClose={() => setDish(null)} defaultMeal={dish?.meal} editing={!!dish?.entry}
          initial={dish?.entry ? { name: dish.entry.name, total: dish.entry.per100, meal: dish.entry.meal } : dish?.food ? { name: dish.food.name, total: dish.food.per100 } : undefined}
          canSave={!(dish?.food || dish?.entry?.key.startsWith('p:'))}
          onConfirm={({ name, total, meal, save }) => {
            let key = dish?.entry?.key ?? dish?.food?.key ?? `plat:${uid('pl')}`
            if (save) { const fid = uid('nf'); saveCustomFood({ id: fid, clientId, name, per100: total, dish: true, at: new Date().toISOString() }); key = `p:${fid}` }
            const fields = { meal, key, name, grams: 100, per100: total, dish: true }
            if (dish?.entry) updateFoodEntry(clientId, date, dish.entry.id, fields)
            else addFoodEntries(clientId, date, [fields])
            toast(dish?.entry ? 'Plat modifié' : save ? 'Ajouté et gardé dans tes aliments' : 'Ajouté')
            setDish(null)
          }}
          onDelete={dish?.entry ? () => { removeFoodEntry(clientId, date, dish.entry!.id); setDish(null); toast('Retiré') } : undefined} />
        <QuantitySheet open={!!picked} food={picked?.food} onClose={() => setPicked(null)}
          defaultMeal={picked?.meal}
          onConfirm={({ grams, meal, portions, food: f }) => {
            addFoodEntries(clientId, date, [{ meal, key: f.key, name: f.name, grams, per100: f.per100, ...(portions !== undefined ? { portions, portionG: f.portionG } : f.portionG ? { portionG: f.portionG } : {}) }])
            setPicked(null); toast('Ajouté')
          }} />
        <QuantitySheet open={!!editing} food={editing ? { key: editing.key, name: editing.name, per100: editing.per100, portionG: editing.portionG } : undefined} onClose={() => setEditing(null)}
          initial={editing ? { grams: editing.grams, meal: editing.meal, portions: editing.portions } : undefined}
          onConfirm={({ grams, meal, portions, food: f }) => { updateFoodEntry(clientId, date, editing!.id, { grams, meal, portions, ...(f.key !== editing!.key ? { key: f.key, name: f.name, per100: f.per100 } : {}) }); setEditing(null) }}
          onDelete={() => { removeFoodEntry(clientId, date, editing!.id); setEditing(null); toast('Retiré') }} />
      </>}
    </div>
  )
}

// ------------------------------------------------------------------ objectifs

function NumField({ label, value, placeholder, onCommit, suffix, disabled }: { label: string; value?: number; placeholder?: number; onCommit: (v: number | undefined) => void; suffix?: string; disabled?: boolean }) {
  const [v, setV] = useState(value !== undefined ? String(value) : '')
  useEffect(() => setV(value !== undefined ? String(value) : ''), [value])
  return (
    <label className="text-[12.5px] text-muted font-medium min-w-0">{label}
      <div className="flex items-center gap-1.5 mt-1"><input className={input} inputMode="decimal" disabled={disabled} placeholder={placeholder !== undefined ? String(placeholder) : '—'} value={v}
        onChange={(e) => setV(e.target.value.replace(/[^\d,.]/g, '').slice(0, 6))} onBlur={() => { const n = toNum(v); if (n !== value) onCommit(n) }} />{suffix && <span className="shrink-0">{suffix}</span>}</div>
    </label>
  )
}

/** Phase de test : Garmin ne publie pas les noms de ses champs. Si la dépense de la montre n'est pas lue, on montre ce que Garmin a répondu (noms des champs, jamais les valeurs). */
function SpendProbe({ probe, estimated }: { probe?: string; estimated: boolean }) {
  return (
    <details className="mt-2 text-[12px] text-muted">
      <summary className="cursor-pointer">{estimated ? 'Calories de la montre non reçues : estimation avec tes pas et tes activités' : 'Détails techniques'}</summary>
      <div className="mt-1 break-words">{probe ?? 'Pas encore de synchronisation Garmin depuis la mise à jour.'}</div>
    </details>
  )
}

function Goals({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const db = useDB()
  const today = todayISO()
  const t = targetFor(db, clientId, today, today)
  const s = t.settings
  const p = t.plan
  const kg = t.body?.weightKg
  const set = (patch: Parameters<typeof setNutritionSettings>[1]) => { if (canEdit) setNutritionSettings(clientId, patch) }
  const setCustom = (k: 'kcal' | 'trainKcal' | 'restKcal' | 'proteinG' | 'fatG', v: number | undefined) => set({ custom: { ...s.custom, [k]: v } })
  const changeGoal = (g: Goal) => set({ goal: g, rate: undefined, offset: 0, startedAt: today, ...(g === 'reverse' ? { reverseStartKcal: p?.base, reverseStep: 75 } : { reverseStartKcal: undefined }) })
  const rates = s.goal === 'seche' ? [0.25, 0.5, 0.75, 1] : s.goal === 'prise' ? [0.1, 0.25, 0.5] : []
  const prop = kg && p ? proposedMacros(s.goal, kg, p.base) : undefined
  const macros = kg && p ? macrosFor(s, kg, p.base) : undefined

  return (
    <div className="flex flex-col gap-3">
      {/* corps */}
      <Card className="p-4">
        <div className="font-bold mb-1">Toi</div>
        <div className="text-[13px] text-muted mb-3">{t.body ? `${t.body.sex === 'femme' ? 'Femme' : 'Homme'}, ${t.body.age} ans, ${t.body.heightCm} cm, ${String(Math.round(t.body.weightKg * 10) / 10).replace('.', ',')} kg${t.body.bodyFatPct ? `, ${t.body.bodyFatPct} % de masse grasse` : ''}. Le poids vient de ta balance (moyenne 7 jours) dès qu'il y a des pesées.` : `Il manque : ${t.missing.join(', ')}.`}</div>
        <div className="flex gap-2 mb-2">{(['homme', 'femme'] as const).map((x) => <Chip key={x} active={(s.body?.sex ?? t.body?.sex) === x} color={DIET} onClick={() => set({ body: { ...s.body, sex: x } })}>{x === 'homme' ? 'Homme' : 'Femme'}</Chip>)}</div>
        <div className="grid grid-cols-3 gap-2">
          <label className="text-[12.5px] text-muted font-medium">Naissance<input type="date" className={input + ' mt-1 px-2 text-[14px]'} disabled={!canEdit} value={s.body?.birthDate ?? questionnaireOf(db, clientId)?.birthDate ?? ''} onChange={(e) => set({ body: { ...s.body, birthDate: e.target.value || undefined } })} /></label>
          <NumField label="Taille" suffix="cm" disabled={!canEdit} value={s.body?.heightCm} placeholder={t.body?.heightCm} onCommit={(v) => set({ body: { ...s.body, heightCm: v } })} />
          <NumField label="Masse grasse" suffix="%" disabled={!canEdit} value={s.body?.bodyFatPct} placeholder={t.body?.bodyFatPct} onCommit={(v) => set({ body: { ...s.body, bodyFatPct: v } })} />
        </div>
      </Card>

      {/* objectif */}
      <Card className="p-4">
        <div className="font-bold mb-2">Objectif</div>
        <div className="grid grid-cols-2 gap-2">{GOALS.map((g) => (
          <button key={g.id} disabled={!canEdit} onClick={() => changeGoal(g.id)} className="text-left rounded-[14px] p-3 border-2 transition-colors" style={{ borderColor: s.goal === g.id ? DIET : 'transparent', background: 'var(--surface2)' }}>
            <div className="font-bold text-[15px]">{g.label}</div><div className="text-[12px] text-muted leading-snug">{g.text}</div>
          </button>))}</div>
        {rates.length > 0 && <><div className="text-[13px] text-muted mt-3 mb-1.5">Rythme visé ({s.goal === 'seche' ? 'perte' : 'prise'} par semaine)</div>
          <div className="flex flex-wrap gap-2">{rates.map((r) => <Chip key={r} active={(s.rate ?? defaultRate(s.goal)) === r} color={DIET} onClick={() => set({ rate: r })}>{String(r).replace('.', ',')} % du poids</Chip>)}</div></>}
        {s.goal === 'reverse' && <div className="grid grid-cols-2 gap-2 mt-3">
          <NumField label="Apport de départ" suffix="kcal" disabled={!canEdit} value={s.reverseStartKcal} onCommit={(v) => set({ reverseStartKcal: v, offset: 0 })} />
          <NumField label="Hausse par semaine" suffix="kcal" disabled={!canEdit} value={s.reverseStep ?? 75} onCommit={(v) => set({ reverseStep: v })} />
        </div>}
        {p && <p className="text-[13px] text-muted mt-3">{p.goalNote}</p>}
      </Card>

      {/* méthode */}
      <Card className="p-4">
        <div className="font-bold mb-2">Méthode de calcul</div>
        <Segmented value={s.method} onChange={(m) => set({ method: m })} options={[{ value: 'mind', label: 'Mon activité réelle' }, { value: 'calculateur', label: 'Calculateur classique' }]} />
        <p className="text-[12.5px] text-muted mt-2">{s.method === 'mind' ? 'MIND part de ton métabolisme, puis ajoute tes pas réels (montre) et tes séances (programme). Ça bouge avec ton activité.' : 'Méthode des calculateurs en ligne : métabolisme de base (équation au choix) × niveau d\'activité. Une base solide pour démarrer.'}</p>
        <label className="block text-[12.5px] text-muted font-medium mt-3">Équation du métabolisme de base
          <select className={input + ' mt-1 text-[15px]'} disabled={!canEdit} value={s.equation} onChange={(e) => set({ equation: e.target.value as typeof s.equation })}>
            {EQUATIONS.map((q) => <option key={q.id} value={q.id}>{q.label}{q.needsLbm && !t.body?.bodyFatPct ? ' — indique ta masse grasse' : ''}</option>)}
          </select></label>
        {s.method === 'calculateur' && <div className="flex flex-col gap-1.5 mt-3">{NAP_LEVELS.map((n) => (
          <button key={n.value} disabled={!canEdit} onClick={() => set({ nap: n.value })} className="flex items-center gap-3 text-left rounded-[12px] px-3 py-2.5 bg-surface2 border-2" style={{ borderColor: s.nap === n.value ? DIET : 'transparent' }}>
            <div className="flex-1"><div className="font-semibold text-[14.5px]">{n.label}</div><div className="text-[12px] text-muted">{n.text}</div></div><div className="text-[13px] font-bold num text-muted">× {String(n.value).replace('.', ',')}</div>
          </button>))}</div>}
        {p && <div className="mt-3 bg-surface2 rounded-[14px] p-3 text-[13.5px]">
          {p.parts.map((x) => <div key={x.label} className="flex justify-between py-0.5"><span className="text-muted">{x.label}</span><span className="num font-semibold">{x.kcal.toLocaleString('fr-FR')} kcal</span></div>)}
          <div className="flex justify-between pt-1.5 mt-1 border-t border-sep font-bold"><span>Maintien estimé</span><span className="num">{fmtKcal(p.tdee)}</span></div>
          {s.offset !== 0 && <div className="flex justify-between py-0.5 text-muted"><span>Ajustements acceptés</span><span className="num">{s.offset > 0 ? '+' : ''}{s.offset} kcal</span></div>}
        </div>}
      </Card>

      {/* calories */}
      {p && <Card className="p-4">
        <div className="flex items-center justify-between"><div className="font-bold">Calories</div><div className="text-[13px] text-muted">Proposé : <span className="font-bold num" style={{ color: DIET }}>{fmtKcal(p.proposed)}</span></div></div>
        {s.goal === 'maintien' && (s.adaptive || hasWatchData(db, clientId, today)) && <>
          <div className="flex items-center gap-3 mt-3"><div className="flex-1"><div className="font-semibold text-[15px]">Selon ma dépense</div><div className="text-[12.5px] text-muted">Ton objectif augmente pendant la journée si tu es plus actif que d'habitude, jusqu'à +{SPEND_CAP} kcal. Calculé avec les données de ta montre.</div></div>
            <Toggle checked={!!s.adaptive} onChange={() => set(s.adaptive ? { adaptive: false } : { adaptive: true, cycling: false })} label="Calories selon ma dépense" /></div>
          {s.adaptive && (t.spend
            ? <p className="text-[12.5px] text-muted mt-2">Aujourd'hui : {fmtKcal(p.base - t.spend.reduction)} de base{t.spend.bonus > 0 ? ` + ${t.spend.bonus} kcal d'activité` : ', pas de bonus pour l\'instant'}. Ta base est légèrement sous ton maintien pour compenser les jours actifs : sur la semaine, tu restes au maintien.</p>
            : <p className="text-[12.5px] mt-2" style={{ color: 'var(--warn)' }}>Il faut au moins 5 jours de données de ta montre : en attendant, l'objectif reste fixe.</p>)}
          {s.adaptive && t.spend?.source !== 'montre' && <SpendProbe probe={linkOf(db, clientId)?.kcalProbe} estimated={t.spend?.source === 'pas'} />}
        </>}
        {!spendMode(s) && <><div className="flex items-center gap-3 mt-3"><div className="flex-1"><div className="font-semibold text-[15px]">Varier selon les jours</div><div className="text-[12.5px] text-muted">Plus les jours de séance ou de sortie, moins les jours de repos (même total sur la semaine).</div></div>
          <Toggle checked={s.cycling} onChange={() => set({ cycling: !s.cycling })} label="Varier les calories selon les jours" /></div>
        {s.cycling
          ? <div className="grid grid-cols-2 gap-2 mt-3">
              <NumField label="Jours d'entraînement" suffix="kcal" disabled={!canEdit} value={s.custom?.trainKcal} placeholder={p.proposedTrain} onCommit={(v) => setCustom('trainKcal', v)} />
              <NumField label="Jours de repos" suffix="kcal" disabled={!canEdit} value={s.custom?.restKcal} placeholder={p.proposedRest} onCommit={(v) => setCustom('restKcal', v)} />
            </div>
          : <div className="mt-3"><NumField label="Mes calories (vide = la proposition)" suffix="kcal" disabled={!canEdit} value={s.custom?.kcal} placeholder={p.proposed} onCommit={(v) => setCustom('kcal', v)} /></div>}
        {s.cycling && p.proposedTrain !== undefined && <p className="text-[12.5px] text-muted mt-2">Proposé : {fmtKcal(p.proposedTrain)} les jours d'entraînement, {fmtKcal(p.proposedRest!)} les jours de repos. Laisse vide pour suivre la proposition.</p>}
        {s.cycling && t.activity?.trainingDays === 0 && <p className="text-[12.5px] mt-2" style={{ color: 'var(--warn)' }}>Aucune séance prévue cette semaine : les calories restent les mêmes tous les jours.</p>}</>}
        {spendMode(s) && <div className="mt-3"><NumField label="Ma base (vide = la proposition)" suffix="kcal" disabled={!canEdit} value={s.custom?.kcal} placeholder={p.proposed} onCommit={(v) => setCustom('kcal', v)} /></div>}
        {p.customKcal && canEdit && <button className="text-[14px] font-semibold mt-2" style={{ color: DIET }} onClick={() => set({ custom: { ...s.custom, kcal: undefined, trainKcal: undefined, restKcal: undefined } })}>Revenir à la proposition de MIND</button>}
      </Card>}

      {/* macros */}
      {macros && prop && <Card className="p-4">
        <div className="font-bold">Macros</div>
        <div className="text-[12.5px] text-muted mb-3">Proposé : protéines {prop.p} g ({s.goal === 'seche' ? '2,2' : s.goal === 'prise' ? '1,8' : '2'} g/kg), lipides {prop.f} g, glucides = le reste. Mets tes propres grammes si tu veux.</div>
        <div className="grid grid-cols-2 gap-2">
          <NumField label="Protéines" suffix="g" disabled={!canEdit} value={s.custom?.proteinG} placeholder={prop.p} onCommit={(v) => setCustom('proteinG', v)} />
          <NumField label="Lipides" suffix="g" disabled={!canEdit} value={s.custom?.fatG} placeholder={prop.f} onCommit={(v) => setCustom('fatG', v)} />
        </div>
        <div className="grid grid-cols-4 gap-2 mt-3 text-center">
          {([['Prot.', macros.p, MACRO_COLORS.p], ['Gluc.', macros.c, MACRO_COLORS.c], ['Lip.', macros.f, MACRO_COLORS.f], ['Fibres', macros.fib, MACRO_COLORS.fib]] as const).map(([l, v, c]) => (
            <div key={l} className="bg-surface2 rounded-[12px] py-2"><div className="text-[17px] font-extrabold num" style={{ color: c }}>{v} g</div><div className="text-[11px] text-muted font-semibold">{l}</div></div>))}
        </div>
        <p className="text-[12px] text-muted mt-2">Pour {fmtKcal(p!.base)}{spendMode(s) ? '. Quand ton objectif monte avec ta dépense, seuls les glucides changent.' : ' (moyenne). Les jours d\'entraînement, seuls les glucides changent.'}</p>
        {p!.customMacros && canEdit && <button className="text-[14px] font-semibold mt-2" style={{ color: DIET }} onClick={() => set({ custom: { ...s.custom, proteinG: undefined, fatG: undefined } })}>Revenir aux macros proposées</button>}
      </Card>}
    </div>
  )
}

// ------------------------------------------------------------------ recettes

function RecipeEditor({ open, onClose, clientId, recipe }: { open: boolean; onClose: () => void; clientId: string; recipe?: Recipe }) {
  const [r, setR] = useState<Recipe>(() => recipe ?? { id: uid('rc'), clientId, name: '', portions: 4, ingredients: [], at: '' })
  const [picker, setPicker] = useState(false)
  useEffect(() => { if (open) setR(recipe ?? { id: uid('rc'), clientId, name: '', portions: 4, ingredients: [], at: '' }) }, [open, recipe?.id])
  const f = useMemo(() => recipeFood(r), [r])
  const per = (x: number) => Math.round((x * f.portionG) / 100)
  const save = () => { saveRecipe({ ...r, name: r.name.trim(), at: new Date().toISOString() }); toast('Recette enregistrée'); onClose() }
  return (
    <Sheet open={open} onClose={onClose} title={recipe ? 'Modifier la recette' : 'Nouvelle recette'} tall>
      <div className="flex flex-col gap-3">
        <input className={input + ' h-12 text-[17px] font-semibold'} style={{ fontVariantNumeric: 'normal' }} placeholder="Blanquette de veau" aria-label="Nom de la recette" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />
        <div className="grid grid-cols-2 gap-2">
          <NumField label="Portions" value={r.portions} onCommit={(v) => setR({ ...r, portions: Math.max(1, Math.round(v ?? 1)) })} />
          <NumField label="Poids cuit total (facultatif)" suffix="g" value={r.cookedG} placeholder={Math.round(r.ingredients.reduce((g, i) => g + i.grams, 0)) || undefined} onCommit={(v) => setR({ ...r, cookedG: v })} />
        </div>
        <div className="t-over text-muted px-1 mt-1">Ingrédients</div>
        <Card className="divide-y divide-sep overflow-hidden">
          {r.ingredients.map((i, k) => (
            <div key={k} className="flex items-center gap-2 px-3 py-2">
              <div className="flex-1 min-w-0 text-[14.5px] font-semibold truncate">{i.name}</div>
              <input className="w-20 h-10 rounded-[10px] bg-surface2 px-2 text-right num outline-none" inputMode="decimal" aria-label={`Grammes de ${i.name}`} value={i.grams || ''} onChange={(e) => { const g = Number(e.target.value.replace(',', '.')) || 0; setR({ ...r, ingredients: r.ingredients.map((x, j) => (j === k ? { ...x, grams: g } : x)) }) }} />
              <span className="text-muted text-[13px]">g</span>
              <button aria-label={`Retirer ${i.name}`} className="w-9 h-9 flex items-center justify-center text-muted" onClick={() => setR({ ...r, ingredients: r.ingredients.filter((_, j) => j !== k) })}><Icon name="x" size={16} /></button>
            </div>))}
          <button className="w-full flex items-center justify-center gap-1.5 py-3 font-semibold" style={{ color: DIET }} onClick={() => setPicker(true)}><Icon name="plus" size={17} />Ajouter un ingrédient</button>
        </Card>
        {r.ingredients.length > 0 && <div className="bg-surface2 rounded-[14px] p-3 text-[13.5px]">
          <div className="font-semibold">1 portion = {f.portionG} g</div>
          <div className="text-muted num">{per(f.per100.kcal)} kcal · P {per(f.per100.p)} · G {per(f.per100.c)} · L {per(f.per100.f)} · fibres {per(f.per100.fib)}</div>
        </div>}
        <Button full color={DIET} disabled={!r.name.trim() || !r.ingredients.length} onClick={save}>Enregistrer la recette</Button>
        {recipe && <Button full variant="danger" onClick={() => { deleteRecipe(recipe.id); toast('Recette supprimée'); onClose() }}>Supprimer</Button>}
      </div>
      <FoodPicker open={picker} onClose={() => setPicker(false)} clientId={clientId} allowRecipes={false} title="Ajouter un ingrédient"
        onPick={(food) => { setR((x) => ({ ...x, ingredients: [...x.ingredients, { key: food.key, name: food.name, grams: food.portionG ?? 100, per100: food.per100 }] })); setPicker(false) }} />
    </Sheet>
  )
}

function Recipes({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const db = useDB()
  const list = db.recipes.filter((r) => r.clientId === clientId).sort((a, b) => a.name.localeCompare(b.name))
  const [edit, setEdit] = useState<{ recipe?: Recipe } | null>(null)
  return (
    <div>
      <p className="text-[14px] text-muted mb-3 px-1">Enregistre un plat une fois avec tous ses ingrédients. Ensuite, tape son nom dans la recherche et ajoute une portion.</p>
      {list.length > 0 && <Card className="divide-y divide-sep overflow-hidden mb-3">
        {list.map((r) => { const f = recipeFood(r); return (
          <button key={r.id} disabled={!canEdit} className="w-full text-left flex items-center gap-3 px-3.5 py-3 active:bg-surface2" onClick={() => setEdit({ recipe: r })}>
            <div className="flex-1 min-w-0"><div className="font-semibold">{r.name}</div><div className="text-[12.5px] text-muted num">{r.portions} portions de {f.portionG} g · {Math.round((f.per100.kcal * f.portionG) / 100)} kcal la portion · {r.ingredients.length} ingrédients</div></div>
            {canEdit && <Icon name="chevron" size={18} color="var(--faint)" />}
          </button>) })}
      </Card>}
      {canEdit && <Button full color={DIET} onClick={() => setEdit({})}><Icon name="plus" size={18} /> Nouvelle recette</Button>}
      {!canEdit && !list.length && <p className="text-muted px-1">Aucune recette.</p>}
      {canEdit && <RecipeEditor open={!!edit} onClose={() => setEdit(null)} clientId={clientId} recipe={edit?.recipe} />}
    </div>
  )
}
