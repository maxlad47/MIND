// Diète : résumé du jour, choix d'un aliment (recherche Ciqual, produits, recettes, récents, code-barres), quantité,
// proposition de la semaine, carte de l'accueil, rubrique du profil.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { cookState, cookTwin, MEALS, recipeFood, roundM, scale, searchFoods, totalOf, type CookState, type Macros, type Meal } from '@/engine/nutrition'
import { todayISO, uid } from '@/engine/utils'
import { loadCiqual, productByBarcode, searchProducts, targetFor } from '@/lib/nutrition'
import { decideSuggestion, modulesOf, nutritionDayOf, saveCustomFood, setModule, useDB, usesNutrition } from '@/lib/store'
import { Button, Card, Chip, Group, Icon, Row, RowIcon, Segmented, Sheet, Toggle, toast } from './kit'

const Scanner = lazy(() => import('./scanner'))

export const DIET = 'var(--diet)'
export const MACRO_COLORS = { p: '#FF6B6B', c: '#FFB340', f: '#5AC8FA', fib: '#30D158' }
const input = 'w-full h-12 rounded-[14px] bg-surface2 px-4 outline-none focus:ring-2 focus:ring-inset focus:ring-accent/60 text-[16px]'
const toNum = (s: string) => { const n = Number(s.replace(',', '.')); return Number.isFinite(n) ? n : NaN }
export const fmtG = (n: number) => `${Math.round(n)} g`
export const fr = (n: number) => String(n).replace('.', ',')
export const fmtKcal = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} kcal`

/** `dish` : plat entier, `per100` = valeurs du plat entier. */
export interface PickedFood { key: string; name: string; per100: Macros; portionG?: number; portionLabel?: string; dish?: boolean }

/** Repas probable d'après l'heure. */
const mealNow = (): Meal => { const h = new Date().getHours(); return h < 10 ? 'petitdej' : h < 15 ? 'dejeuner' : h < 18 ? 'collation' : 'diner' }

/** Pastille « ESTIMÉ » : plat entier noté avec ses totaux, pas pesé. */
export function DishBadge() {
  return <span className="inline-block align-[1px] text-[10.5px] font-extrabold tracking-wide uppercase rounded-[6px] px-1.5 py-[1px] mr-1.5" style={{ color: DIET, background: `color-mix(in srgb, ${DIET} 16%, transparent)` }}>estimé</span>
}

const COOK_COLOR: Record<CookState, string> = { cru: '#5AC8FA', cuit: '#FF9F0A' }
/** Pastille « CRU » / « CUIT » : 100 g de pâtes cuites n'ont rien à voir avec 100 g de pâtes crues. */
export function CookBadge({ name, state = cookState(name) }: { name: string; state?: CookState }) {
  if (!state) return null
  return <span className="inline-block align-[1px] text-[10.5px] font-extrabold tracking-wide uppercase rounded-[6px] px-1.5 py-[1px] mr-1.5" style={{ color: COOK_COLOR[state], background: `color-mix(in srgb, ${COOK_COLOR[state]} 16%, transparent)` }}>{state}</span>
}

// ------------------------------------------------------------------ résumé

function Bar({ label, value, target, color }: { label: string; value: number; target?: number; color: string }) {
  const pct = target ? Math.min(100, (value / target) * 100) : 0
  const over = target !== undefined && value > target * 1.05
  return (
    <div className="min-w-0">
      <div className="text-[11.5px] font-semibold text-muted truncate">{label}</div>
      <div className="mt-1 h-[6px] rounded-full bg-surface2 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} /></div>
      <div className="text-[12.5px] font-bold num mt-1 whitespace-nowrap" style={over ? { color: '#FF9F0A' } : undefined}>{Math.round(value)}{target !== undefined ? <span className="text-muted font-medium"> / {target} g</span> : ' g'}</div>
    </div>
  )
}

export function MacroSummary({ eaten, target, trainingDay, label, note }: { eaten: Macros; target?: Macros; trainingDay?: boolean; label?: string; note?: string }) {
  const left = target ? Math.round(target.kcal - eaten.kcal) : undefined
  const pct = target ? Math.min(1, eaten.kcal / target.kcal) : 0
  const R = 34, C = 2 * Math.PI * R
  return (
    <Card className="p-4">
      <div className="flex items-center gap-4">
        <svg width="84" height="84" viewBox="0 0 84 84" className="shrink-0" role="img" aria-label={`${Math.round(eaten.kcal)} kcal sur ${target?.kcal ?? '—'}`}>
          <circle cx="42" cy="42" r={R} fill="none" stroke="var(--surface2)" strokeWidth="9" />
          {pct > 0 && <circle cx="42" cy="42" r={R} fill="none" stroke={left !== undefined && left < 0 ? '#FF9F0A' : DIET} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${pct * C} ${C}`} transform="rotate(-90 42 42)" />}
          <text x="42" y="40" textAnchor="middle" className="num" style={{ fontSize: 17, fontWeight: 800, fill: 'var(--text)' }}>{Math.round(eaten.kcal)}</text>
          <text x="42" y="55" textAnchor="middle" style={{ fontSize: 10, fontWeight: 600, fill: 'var(--muted)' }}>kcal</text>
        </svg>
        <div className="flex-1 min-w-0">
          {target ? (<>
            <div className="text-[13px] text-muted font-semibold">{label ?? (trainingDay === undefined ? 'Objectif' : trainingDay ? 'Jour d\'entraînement' : 'Jour de repos')} · {fmtKcal(target.kcal)}</div>
            <div className="text-[24px] font-extrabold tracking-tight num leading-tight">{left! >= 0 ? `${left!.toLocaleString('fr-FR')} kcal` : `+${(-left!).toLocaleString('fr-FR')} kcal`}</div>
            <div className="text-[12.5px] text-muted">{left! >= 0 ? 'restantes' : 'au-dessus de l\'objectif'}</div>
            {note && <div className="text-[12px] font-semibold mt-0.5" style={{ color: DIET }}>{note}</div>}
          </>) : <div className="text-[14px] text-muted">Règle tes objectifs pour voir ce qu'il te reste.</div>}
        </div>
      </div>
      <div className="grid grid-cols-4 gap-3 mt-4">
        <Bar label="Prot." value={eaten.p} target={target?.p} color={MACRO_COLORS.p} />
        <Bar label="Gluc." value={eaten.c} target={target?.c} color={MACRO_COLORS.c} />
        <Bar label="Lip." value={eaten.f} target={target?.f} color={MACRO_COLORS.f} />
        <Bar label="Fibres" value={eaten.fib} target={target?.fib} color={MACRO_COLORS.fib} />
      </div>
    </Card>
  )
}

// ------------------------------------------------------------------ quantité

/** Quantité en grammes ou en portions, repas, aperçu des valeurs. `initial` : modification d'un aliment déjà noté. */
export function QuantitySheet({ food, open, onClose, onConfirm, onDelete, initial, defaultMeal }: {
  food?: PickedFood; open: boolean; onClose: () => void
  /** `food` : l'aliment retenu, qui peut être l'autre état (cru ↔ cuit) si le client a changé ce qu'il a pesé. */
  onConfirm: (v: { grams: number; meal: Meal; portions?: number; food: PickedFood }) => void
  onDelete?: () => void
  initial?: { grams: number; meal: Meal; portions?: number }
  /** Ajout depuis un repas précis. */
  defaultMeal?: Meal
}) {
  const guessMeal = mealNow()
  const [meal, setMeal] = useState<Meal>(initial?.meal ?? defaultMeal ?? guessMeal)
  const [unit, setUnit] = useState<'g' | 'portion'>(initial?.portions || (food?.portionG && !initial) ? 'portion' : 'g')
  const [qty, setQty] = useState('')
  const [cur, setCur] = useState(food)
  const [twin, setTwin] = useState<PickedFood | undefined>()
  useEffect(() => {
    if (!open) return
    setCur(food); setTwin(undefined)
    if (food?.key.startsWith('c:') && cookState(food.name)) loadCiqual().then((l) => setTwin(cookTwin(food, l))).catch(() => {})
    setMeal(initial?.meal ?? defaultMeal ?? guessMeal)
    const portion = !!food?.portionG && (initial ? initial.portions !== undefined : true)
    setUnit(portion ? 'portion' : 'g')
    setQty(initial ? String(portion ? initial.portions ?? 1 : initial.grams).replace('.', ',') : portion ? '1' : '100')
  }, [open, food?.key])
  if (!food || !cur) return null
  const state = cookState(cur.name)
  const raw = cur.key.startsWith('off:') || cur.key.startsWith('p:')
  const n = toNum(qty)
  const grams = unit === 'portion' && food.portionG ? n * food.portionG : n
  const m = Number.isFinite(grams) && grams > 0 ? roundM(scale(cur.per100, grams)) : undefined
  return (
    <Sheet open={open} onClose={onClose} title={food.name}>
      <div className="flex flex-col gap-3">
        {twin && state ? (
          <div>
            <div className="text-[13px] text-muted font-semibold mb-1.5 ml-1">Tu as pesé l'aliment…</div>
            <Segmented value={state} onChange={(v) => { if (v !== state) { const t = twin; setTwin(cur); setCur(t) } }} options={[{ value: 'cru', label: 'Cru (avant cuisson)' }, { value: 'cuit', label: "Cuit (dans l'assiette)" }]} />
            <div className="text-[12px] text-muted mt-1.5 ml-1 leading-snug">{cur.name}</div>
          </div>
        ) : state ? <div className="text-[13px] text-muted"><CookBadge name={cur.name} />Valeurs pour l'aliment {state === 'cru' ? 'cru, pesé avant cuisson' : 'cuit, pesé après cuisson'}.</div>
          : raw ? <div className="text-[12.5px] text-muted leading-snug">Valeurs de l'étiquette : produit tel que vendu. Pour des pâtes, du riz… pèse-les avant cuisson.</div> : null}
        <div className="flex flex-wrap gap-2">{MEALS.map((x) => <Chip key={x.id} active={meal === x.id} color={DIET} onClick={() => setMeal(x.id)}>{x.label}</Chip>)}</div>
        {food.portionG ? <Segmented value={unit} onChange={(u) => { setUnit(u); setQty(u === 'portion' ? '1' : String(food.portionG)) }} options={[{ value: 'portion', label: `Portion (${food.portionG} g)` }, { value: 'g', label: 'Grammes' }]} /> : null}
        <div className="flex items-center gap-2">
          <input className={input + ' text-[20px] font-bold num'} inputMode="decimal" autoFocus aria-label={unit === 'g' ? 'Quantité en grammes' : 'Nombre de portions'} value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d,.]/g, '').slice(0, 6))} />
          <span className="text-muted font-semibold w-20">{unit === 'g' ? 'grammes' : 'portion(s)'}</span>
        </div>
        <div className="grid grid-cols-5 gap-2 text-center bg-surface2 rounded-[14px] p-3">
          {([['kcal', m?.kcal, DIET], ['Prot.', m?.p, MACRO_COLORS.p], ['Gluc.', m?.c, MACRO_COLORS.c], ['Lip.', m?.f, MACRO_COLORS.f], ['Fibres', m?.fib, MACRO_COLORS.fib]] as const).map(([l, v, c]) => (
            <div key={l}><div className="text-[16px] font-extrabold num" style={{ color: c }}>{v === undefined ? '—' : Math.round(v)}</div><div className="text-[11px] text-muted font-semibold">{l}</div></div>
          ))}
        </div>
        <div className="text-[12px] text-muted">Pour 100 g{state ? ` ${state}` : ''} : {fr(cur.per100.kcal)} kcal · P {fr(cur.per100.p)} · G {fr(cur.per100.c)} · L {fr(cur.per100.f)} · fibres {fr(cur.per100.fib)}</div>
        <Button full color={DIET} disabled={!m} onClick={() => onConfirm({ grams: Math.round(grams * 10) / 10, meal, food: cur, ...(unit === 'portion' ? { portions: n } : {}) })}>{initial ? 'Enregistrer' : 'Ajouter'}</Button>
        {onDelete && <Button full variant="danger" onClick={onDelete}>Retirer</Button>}
      </div>
    </Sheet>
  )
}

// ------------------------------------------------------------------ plat entier

export interface DishValues { name: string; total: Macros; meal: Meal; save: boolean }

/** Plat entier (restaurant, estimation ChatGPT…) : nom, kcal et macros du plat, sans aliments ni poids. */
export function DishSheet({ open, onClose, onConfirm, onDelete, initial, defaultMeal, canSave = true, editing = false }: {
  open: boolean; onClose: () => void
  onConfirm: (v: DishValues) => void
  onDelete?: () => void
  initial?: { name: string; total: Macros; meal?: Meal }
  defaultMeal?: Meal
  /** Proposer « garder dans mes aliments » (pas pour un plat déjà gardé). */
  canSave?: boolean
  editing?: boolean
}) {
  const empty = { name: '', kcal: '', p: '', c: '', f: '', fib: '' }
  const [v, setV] = useState(empty)
  const [meal, setMeal] = useState<Meal>(defaultMeal ?? mealNow())
  const [save, setSave] = useState(false)
  useEffect(() => {
    if (!open) return
    const t = initial?.total
    const s = (n: number | undefined) => (n ? fr(n) : '')
    setV(initial ? { name: initial.name, kcal: s(t?.kcal), p: s(t?.p), c: s(t?.c), f: s(t?.f), fib: s(t?.fib) } : empty)
    setMeal(initial?.meal ?? defaultMeal ?? mealNow())
    setSave(false)
  }, [open])
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: k === 'name' ? e.target.value.replace(/\n/g, '').slice(0, 80) : e.target.value.replace(/[^\d,.]/g, '').slice(0, 6) })
  const num = (s: string) => { const n = toNum(s); return Number.isFinite(n) && n >= 0 ? n : 0 }
  const ok = !!v.name.trim() && v.kcal.trim() !== '' && Number.isFinite(toNum(v.kcal))
  const field = (k: Exclude<keyof typeof v, 'name'>, label: string, color: string, placeholder?: string) => (
    <label className="text-[12.5px] font-semibold min-w-0" style={{ color }}>{label}
      <input className={input + ' mt-1 h-11 num'} inputMode="decimal" placeholder={placeholder} value={v[k]} onChange={set(k)} /></label>
  )
  return (
    <Sheet open={open} onClose={onClose} title={editing ? 'Modifier le plat' : 'Plat entier'}>
      <div className="flex flex-col gap-3">
        {!editing && <p className="text-[13.5px] text-muted leading-snug">Pour un plat au restaurant ou déjà estimé (ChatGPT, carte du resto…) : entre directement les valeurs du plat entier.</p>}
        <label className="text-[12.5px] text-muted font-medium">Nom du plat<input className={input + ' mt-1 h-11'} placeholder="Burger frites, resto" value={v.name} onChange={set('name')} /></label>
        <div className="flex flex-wrap gap-2">{MEALS.map((x) => <Chip key={x.id} active={meal === x.id} color={DIET} onClick={() => setMeal(x.id)}>{x.label}</Chip>)}</div>
        <div className="grid grid-cols-2 gap-2">{field('kcal', 'kcal', DIET)}{field('p', 'Protéines (g)', MACRO_COLORS.p)}</div>
        <div className="grid grid-cols-3 gap-2">{field('c', 'Glucides (g)', MACRO_COLORS.c)}{field('f', 'Lipides (g)', MACRO_COLORS.f)}{field('fib', 'Fibres (g)', MACRO_COLORS.fib, 'facultatif')}</div>
        {canSave && <div className="flex items-center gap-3 bg-surface2 rounded-[14px] px-3.5 py-3">
          <div className="flex-1"><div className="font-semibold text-[15px]">Garder dans mes aliments</div><div className="text-[12.5px] text-muted">Pour le retrouver dans la recherche la prochaine fois.</div></div>
          <Toggle checked={save} onChange={() => setSave(!save)} label="Garder dans mes aliments" />
        </div>}
        <Button full color={DIET} disabled={!ok} onClick={() => onConfirm({ name: v.name.trim(), meal, save: canSave && save, total: roundM({ kcal: num(v.kcal), p: num(v.p), c: num(v.c), f: num(v.f), fib: num(v.fib) }) })}>{editing ? 'Enregistrer' : 'Ajouter'}</Button>
        {onDelete && <Button full variant="danger" onClick={onDelete}>Retirer</Button>}
      </div>
    </Sheet>
  )
}

// ------------------------------------------------------------------ produit inconnu

function NewProductForm({ clientId, barcode, onDone }: { clientId: string; barcode?: string; onDone: (f: PickedFood) => void }) {
  const [v, setV] = useState({ name: '', kcal: '', p: '', c: '', f: '', fib: '', portion: '' })
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value.replace(k === 'name' ? /[\n]/g : /[^\d,.]/g, '') })
  const ok = v.name.trim() && Number.isFinite(toNum(v.kcal))
  const save = () => {
    const per100 = { kcal: toNum(v.kcal) || 0, p: toNum(v.p) || 0, c: toNum(v.c) || 0, f: toNum(v.f) || 0, fib: toNum(v.fib) || 0 }
    const id = uid('nf')
    const portionG = toNum(v.portion) > 0 ? Math.round(toNum(v.portion)) : undefined
    saveCustomFood({ id, clientId, name: v.name.trim(), barcode, per100, portionG, at: new Date().toISOString() })
    toast('Aliment enregistré : tu le retrouveras dans la recherche')
    onDone({ key: `p:${id}`, name: v.name.trim(), per100, portionG })
  }
  const field = (k: keyof typeof v, label: string) => <label className="text-[12.5px] text-muted font-medium">{label}<input className={input + ' mt-1 h-11'} inputMode="decimal" value={v[k]} onChange={set(k)} /></label>
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-[13.5px] text-muted">Recopie l'étiquette (valeurs pour 100 g). {barcode ? 'La prochaine fois, ce code-barres le retrouvera.' : ''}</p>
      <label className="text-[12.5px] text-muted font-medium">Nom<input className={input + ' mt-1 h-11'} value={v.name} onChange={set('name')} /></label>
      <div className="grid grid-cols-3 gap-2">{field('kcal', 'kcal')}{field('p', 'Protéines')}{field('c', 'Glucides')}</div>
      <div className="grid grid-cols-3 gap-2">{field('f', 'Lipides')}{field('fib', 'Fibres')}{field('portion', 'Portion (g)')}</div>
      <Button full color={DIET} disabled={!ok} onClick={save}>Enregistrer l'aliment</Button>
    </div>
  )
}

// ------------------------------------------------------------------ choix d'un aliment

type Tab = 'chercher' | 'scanner' | 'recettes'

export function FoodPicker({ open, onClose, clientId, onPick, onDish, title = 'Ajouter un aliment', allowRecipes = true }: {
  open: boolean; onClose: () => void; clientId: string; onPick: (f: PickedFood) => void; title?: string; allowRecipes?: boolean
  /** Bouton « Plat entier » (journal seulement : pas pour un ingrédient de recette). Sans lui, les plats gardés sont masqués. */
  onDish?: () => void
}) {
  const db = useDB()
  const [tab, setTab] = useState<Tab>('chercher')
  const [q, setQ] = useState('')
  const [ciqual, setCiqual] = useState<PickedFood[]>([])
  const [products, setProducts] = useState<PickedFood[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [unknown, setUnknown] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  useEffect(() => { if (open) { setQ(''); setProducts(null); setUnknown(null); setCreating(false); setCode(''); setTab('chercher'); loadCiqual().then(setCiqual).catch(() => toast('Table des aliments indisponible (hors ligne ?)')) } }, [open])
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => { setProducts(null); body.current?.scrollTo({ top: 0 }) }, [q, tab])

  const recipes = useMemo(() => db.recipes.filter((r) => r.clientId === clientId).map((r) => { const f = recipeFood(r); return { key: `r:${r.id}`, name: r.name, per100: f.per100, portionG: f.portionG, recipe: true } }), [db.recipes, clientId])
  const dishes = !!onDish
  const custom = useMemo(() => db.customFoods.filter((f) => f.clientId === clientId && (dishes || !f.dish)).map((f) => ({ key: `p:${f.id}`, name: f.brand ? `${f.name} · ${f.brand}` : f.name, per100: f.per100, portionG: f.portionG, dish: f.dish })), [db.customFoods, clientId, dishes])
  const recents = useMemo(() => {
    const seen = new Map<string, PickedFood>()
    const days = db.nutritionDays.filter((d) => d.clientId === clientId).slice(-30).reverse()
    // Les plats entiers non gardés ne reviennent pas dans les récents ; les plats gardés, seulement depuis le journal.
    for (const d of days) for (const e of [...d.entries].reverse()) if (!seen.has(e.key) && !e.key.startsWith('plat:') && (dishes || !e.dish)) seen.set(e.key, { key: e.key, name: e.name, per100: e.per100, portionG: e.portionG, dish: e.dish })
    return [...seen.values()]
  }, [db.nutritionDays, clientId, dishes])

  const mine = [...(allowRecipes ? recipes : []), ...custom]
  const results = q.trim().length >= 2 ? [...searchFoods(mine, q, 10), ...searchFoods(recents.filter((r) => !mine.some((m) => m.key === r.key)), q, 10), ...searchFoods(ciqual, q, 40)] : []
  const uniq = results.filter((r, i) => results.findIndex((x) => x.key === r.key) === i)

  const lookup = async (raw: string) => {
    const c = raw.replace(/\D/g, '')
    if (c.length < 8) { toast('Code-barres incomplet'); return }
    const mineFood = db.customFoods.find((f) => f.clientId === clientId && f.barcode === c)
    if (mineFood) { onPick({ key: `p:${mineFood.id}`, name: mineFood.name, per100: mineFood.per100, portionG: mineFood.portionG }); return }
    setBusy(true)
    try {
      const p = await productByBarcode(c)
      if (p) onPick(p)
      else { setUnknown(c); setCreating(false) }
    } catch { toast('Pas de connexion : réessaie, ou tape le code plus tard') }
    setBusy(false)
  }
  const more = async () => {
    setBusy(true)
    try { setProducts(await searchProducts(q)) } catch { toast('Recherche des produits indisponible pour le moment') }
    setBusy(false)
  }

  const item = (f: PickedFood & { recipe?: boolean }) => (
    <button key={f.key} className="w-full text-left flex items-center gap-3 px-3.5 py-3 active:bg-surface2" onClick={() => onPick(f)}>
      <div className="flex-1 min-w-0"><div className="font-semibold leading-snug">{f.dish ? '🍽️ ' : f.recipe ? '🍲 ' : f.key.startsWith('off:') ? '🛒 ' : ''}{!f.dish && <CookBadge name={f.name} />}{f.name}</div>
        {f.dish
          ? <div className="text-[12.5px] text-muted num">{fr(f.per100.kcal)} kcal · P {fr(f.per100.p)} · G {fr(f.per100.c)} · L {fr(f.per100.f)} <span className="opacity-70">le plat</span></div>
          : <div className="text-[12.5px] text-muted num">{fr(f.per100.kcal)} kcal · P {fr(f.per100.p)} · G {fr(f.per100.c)} · L {fr(f.per100.f)} <span className="opacity-70">/100 g</span>{f.portionG ? ` · portion ${f.portionG} g` : ''}</div>}</div>
      <Icon name="plus" size={18} color={DIET} />
    </button>
  )

  return (
    <Sheet open={open} onClose={onClose} title={title} tall bodyRef={body} header={
      <div className="flex flex-col gap-3">
        <Segmented value={tab} onChange={setTab} options={[{ value: 'chercher', label: 'Chercher' }, { value: 'scanner', label: 'Code-barres' }, ...(allowRecipes ? [{ value: 'recettes' as const, label: 'Recettes' }] : [])]} />
        {tab === 'chercher' && <input className={input} type="search" enterKeyHint="search" placeholder="Riz cru, pâtes cuites, poulet…" aria-label="Chercher un aliment" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />}
      </div>}>
      <div className="flex flex-col gap-3">
        {tab === 'chercher' && (<>
          {onDish && (
            <Card className="overflow-hidden"><button className="w-full text-left flex items-center gap-3 px-3.5 py-3 active:bg-surface2" onClick={onDish}>
              <div className="text-[22px] leading-none">🍽️</div>
              <div className="flex-1 min-w-0"><div className="font-semibold" style={{ color: DIET }}>Plat entier</div><div className="text-[12.5px] text-muted leading-snug">Resto, plat estimé : entre directement ses kcal et macros</div></div>
              <Icon name="chevron" size={16} color="var(--faint)" />
            </button></Card>
          )}
          {q.trim().length < 2 ? (
            recents.length ? (<><div className="t-over text-muted px-1">Récents</div><Card className="divide-y divide-sep overflow-hidden">{recents.slice(0, 12).map(item)}</Card></>)
              : <p className="text-[14px] text-muted px-1">Tape au moins 2 lettres. Plus de 2 000 aliments (table Ciqual de l'ANSES), tes recettes et tes produits scannés.</p>
          ) : (<>
            {uniq.length ? <Card className="divide-y divide-sep overflow-hidden">{uniq.map(item)}</Card> : <p className="text-[14px] text-muted px-1">Aucun aliment de base trouvé.</p>}
            {products === null
              ? <Button full variant="secondary" disabled={busy} onClick={() => void more()}>{busy ? 'Recherche…' : `Chercher « ${q.trim()} » dans les produits du commerce`}</Button>
              : products.length ? (<><div className="t-over text-muted px-1">Produits du commerce</div><Card className="divide-y divide-sep overflow-hidden">{products.map(item)}</Card></>) : <p className="text-[14px] text-muted px-1">Aucun produit trouvé.</p>}
            <button className="text-[14px] font-semibold py-2" style={{ color: DIET }} onClick={() => { setTab('scanner'); setUnknown(''); setCreating(true) }}>Créer un aliment à la main</button>
          </>)}
        </>)}
        {tab === 'scanner' && (unknown !== null ? (
          creating ? <NewProductForm clientId={clientId} barcode={unknown || undefined} onDone={onPick} />
            : <div className="flex flex-col gap-3"><p className="text-[14.5px]">Ce produit ({unknown}) n'est pas dans la base Open Food Facts, ou sans valeurs nutritionnelles.</p>
              <Button full color={DIET} onClick={() => setCreating(true)}>Le créer à partir de l'étiquette</Button>
              <Button full variant="secondary" onClick={() => setUnknown(null)}>Scanner un autre produit</Button></div>
        ) : (<>
          <Suspense fallback={<div className="skeleton aspect-[4/3] rounded-[18px]" />}>{open && tab === 'scanner' && !busy && <Scanner onCode={(c) => void lookup(c)} />}</Suspense>
          {busy && <p className="text-center text-muted py-6">Recherche du produit…</p>}
          <div className="flex gap-2"><input className={input} inputMode="numeric" placeholder="Ou tape le code-barres" aria-label="Code-barres" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 14))} />
            <Button color={DIET} disabled={code.length < 8 || busy} onClick={() => void lookup(code)}>OK</Button></div>
        </>))}
        {tab === 'recettes' && (recipes.length
          ? <Card className="divide-y divide-sep overflow-hidden">{recipes.map(item)}</Card>
          : <p className="text-[14px] text-muted px-1">Pas encore de recette. Crée-les dans l'onglet « Recettes » de la page Diète.</p>)}
      </div>
    </Sheet>
  )
}

// ------------------------------------------------------------------ proposition de la semaine

export function SuggestionCard({ clientId }: { clientId: string }) {
  const db = useDB()
  const today = todayISO()
  const t = targetFor(db, clientId, today, today)
  const s = t.suggestion
  if (!s) return null
  return (
    <Card className="p-4 mb-3" style={{ border: `1px solid color-mix(in srgb, ${DIET} 45%, transparent)` }}>
      <div className="flex items-center gap-1.5 text-[12.5px] font-bold uppercase tracking-wide" style={{ color: DIET }}><Icon name="sparkle" size={15} />Proposition de la semaine</div>
      <div className="font-bold text-[17px] mt-1">{s.title}</div>
      <p className="text-[14px] text-muted mt-0.5">{s.text}</p>
      <div className="flex gap-2 mt-3">
        <Button small full color={DIET} onClick={() => { decideSuggestion(clientId, s, true); toast(s.switchTo ? 'Objectif changé' : `Objectif ajusté (${s.delta > 0 ? '+' : ''}${s.delta} kcal)`) }}>Accepter</Button>
        <Button small full variant="secondary" onClick={() => { decideSuggestion(clientId, s, false); toast('Gardé tel quel') }}>Garder tel quel</Button>
      </div>
    </Card>
  )
}

// ------------------------------------------------------------------ accueil et profil

export function NutritionCard({ clientId }: { clientId: string }) {
  const db = useDB()
  const nav = useNavigate()
  if (!usesNutrition(db, clientId)) return null
  const today = todayISO()
  const t = targetFor(db, clientId, today, today)
  const eaten = totalOf(nutritionDayOf(db, clientId, today)?.entries ?? [])
  const target = t.target
  return (
    <Card className="p-4 mb-4" onClick={() => nav('/diete')}>
      <div className="flex items-center justify-between mb-2"><div className="t-over text-muted">Diète{t.suggestion ? ' · 1 proposition' : ''}</div><Icon name="chevron" size={16} color="var(--faint)" /></div>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0"><div className="text-[24px] font-extrabold tracking-tight num leading-tight">{Math.round(eaten.kcal).toLocaleString('fr-FR')}<span className="text-[15px] text-muted font-semibold"> / {target ? target.kcal.toLocaleString('fr-FR') : '—'} kcal</span></div>
          <div className="text-[12.5px] text-muted">{target ? (t.spend ? (t.spend.bonus > 0 ? `selon ta dépense · +${t.spend.bonus} kcal` : 'selon ta dépense') : t.trainingDay && t.plan?.train !== undefined ? 'jour d\'entraînement' : t.plan?.rest !== undefined ? 'jour de repos' : 'aujourd\'hui') : 'règle tes objectifs'}</div></div>
        <span onClick={(e) => e.stopPropagation()}><Button small variant="tinted" color={DIET} onClick={() => nav('/diete?ajout=1')}><Icon name="plus" size={16} /> Ajouter</Button></span>
      </div>
      {target && <div className="grid grid-cols-3 gap-3 mt-3">
        {([['Prot.', eaten.p, target.p, MACRO_COLORS.p], ['Gluc.', eaten.c, target.c, MACRO_COLORS.c], ['Lip.', eaten.f, target.f, MACRO_COLORS.f]] as const).map(([l, v, tg, c]) => <Bar key={l} label={l} value={v} target={tg} color={c} />)}
      </div>}
    </Card>
  )
}

export function NutritionGroup({ userId }: { userId: string }) {
  const db = useDB()
  const nav = useNavigate()
  const on = !!modulesOf(db, userId)?.nutrition
  return (
    <Group header="Diète" footer={on ? 'Ton coach voit ton journal et tes objectifs.' : 'Facultatif. Note ce que tu manges (code-barres, recherche, recettes) et suis des objectifs calculés sur ton activité réelle.'}>
      <Row><RowIcon name="flame" color={DIET} /><div className="flex-1 font-semibold">Suivre ma diète</div><Toggle checked={on} onChange={() => setModule(userId, 'nutrition', !on)} label="Suivre ma diète" /></Row>
      {on && <Row onClick={() => nav('/diete')}><RowIcon name="today" color={DIET} /><div className="flex-1 font-semibold">Mon journal</div><Icon name="chevron" size={18} color="var(--faint)" /></Row>}
      {on && <Row onClick={() => nav('/diete?onglet=objectifs')}><RowIcon name="target" color={DIET} /><div className="flex-1 font-semibold">Mes objectifs</div><Icon name="chevron" size={18} color="var(--faint)" /></Row>}
    </Group>
  )
}
