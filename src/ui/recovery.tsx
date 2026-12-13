// Récupération, partie légère (sans Recharts) : carte de l'accueil, barre des phases, objectif de pas.
import { useEffect, useState } from 'react'
import { fmtSteps } from '@/engine/runs'
import { type Phases } from '@/engine/recovery'
import { addDays, DAY_NAMES, weekday } from '@/engine/utils'
import { setStepGoal, stepGoalOf, useDB } from '@/lib/store'
import { Button, Chip, Sheet, toast } from './kit'

export const SLEEP = 'var(--sleep)'
export const STEPS = 'var(--steps)'
export const PHASES: { key: keyof Phases; label: string; color: string }[] = [
  { key: 'deepMin', label: 'Profond', color: 'var(--ph-deep)' },
  { key: 'lightMin', label: 'Léger', color: 'var(--ph-light)' },
  { key: 'remMin', label: 'Paradoxal', color: 'var(--ph-rem)' },
  { key: 'awakeMin', label: 'Éveillé', color: 'var(--ph-awake)' },
]

/** « nuit du lundi au mardi » : la nuit porte la date du réveil. */
export function nightLabel(date: string): string {
  return `nuit du ${DAY_NAMES[weekday(addDays(date, -1))]} au ${DAY_NAMES[weekday(date)]}`
}

/** Barre horizontale des phases d'une nuit. */
export function PhaseBar({ phases, height = 8 }: { phases: Phases; height?: number }) {
  const tot = PHASES.reduce((a, p) => a + (phases[p.key] ?? 0), 0)
  if (!tot) return null
  return (
    <div className="flex w-full overflow-hidden rounded-full gap-[2px]" style={{ height }} role="img" aria-label={PHASES.map((p) => `${p.label} ${phases[p.key] ?? 0} min`).join(', ')}>
      {PHASES.map((p) => (phases[p.key] ? <div key={p.key} style={{ width: `${((phases[p.key] ?? 0) / tot) * 100}%`, background: p.color }} /> : null))}
    </div>
  )
}

const PRESETS = [6000, 8000, 10000, 12000, 15000]

/** Choisir un objectif de pas par jour, ou aucun. */
export function StepGoalSheet({ open, onClose, clientId }: { open: boolean; onClose: () => void; clientId: string }) {
  const db = useDB()
  const goal = stepGoalOf(db, clientId)
  const [custom, setCustom] = useState('')
  useEffect(() => { if (open) setCustom(goal && !PRESETS.includes(goal) ? String(goal) : '') }, [open, goal])
  const save = (n: number | undefined) => {
    setStepGoal(clientId, n)
    toast(n ? `Objectif : ${fmtSteps(n)} pas par jour` : 'Objectif de pas retiré')
    onClose()
  }
  const n = Number(custom)
  return (
    <Sheet open={open} onClose={onClose} title="Objectif de pas">
      <div className="flex flex-col gap-4">
        <p className="text-[14.5px] text-muted leading-snug">Un objectif par jour, si tu en veux un. Ta progression s'affiche sur l'accueil et dans Récupération. Sans objectif, tu vois simplement tes pas et ta moyenne.</p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => <Chip key={p} color={STEPS} active={goal === p} onClick={() => save(p)}>{fmtSteps(p)}</Chip>)}
        </div>
        <div className="flex items-center gap-2">
          <input inputMode="numeric" aria-label="Autre objectif de pas" placeholder="Autre (ex. 9 000)" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, '').slice(0, 5))}
            className="flex-1 bg-surface2 rounded-[12px] h-12 px-3.5 outline-none font-semibold num" />
          <Button small color={STEPS} disabled={!(n >= 1000 && n <= 50000)} onClick={() => save(Math.round(n / 100) * 100)}>Valider</Button>
        </div>
        {goal !== undefined && <Button full variant="secondary" onClick={() => save(undefined)}>Pas d'objectif</Button>}
      </div>
    </Sheet>
  )
}
