import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { totalOf } from '@/engine/nutrition'
import { lastNight, scoreLabel } from '@/engine/recovery'
import { fmtSleep, fmtSteps, healthOn } from '@/engine/runs'
import { addDays, shortDate, todayISO } from '@/engine/utils'
import { fmtDelta, fmtKg, summarize, weightsOf } from '@/engine/weight'
import { targetFor } from '@/lib/nutrition'
import { nutritionDayOf, stepGoalOf, useDB, usesNutrition, usesWeight } from '@/lib/store'
import { Card, Icon, SectionTitle } from './kit'
import { DIET } from './nutrition'
import { SLEEP, STEPS } from './recovery'
import { WEIGHT } from './weight'

function Tile({ icon, label, color, value, sub, progress, onClick }: { icon: string; label: string; color: string; value: ReactNode; sub?: ReactNode; progress?: number; onClick: () => void }) {
  return (
    <Card className="p-3.5" onClick={onClick}>
      <div className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color }}><Icon name={icon} size={15} />{label}</div>
      <div className="text-[23px] font-extrabold tracking-tight num leading-tight mt-1">{value}</div>
      {progress !== undefined
        ? <div className="mt-2 h-[5px] rounded-full bg-surface2 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${Math.min(100, progress * 100)}%`, background: color }} /></div>
        : sub && <div className="text-[12.5px] text-muted truncate">{sub}</div>}
    </Card>
  )
}

/** Accueil : « Ma journée » en petites tuiles (nuit, pas, diète, poids). Une tuile n'apparaît que si elle a quelque chose à montrer. */
export function DayTiles({ clientId }: { clientId: string }) {
  const db = useDB()
  const nav = useNavigate()
  const today = todayISO()
  const tiles: ReactNode[] = []

  const night = lastNight(db.health, clientId, today)
  const recentNight = night && night.date >= addDays(today, -1) ? night : undefined
  if (recentNight?.sleepMinutes) tiles.push(
    <Tile key="nuit" icon="moon" label="Nuit" color={SLEEP} value={fmtSleep(recentNight.sleepMinutes)}
      sub={recentNight.sleepScore ? `score ${recentNight.sleepScore} · ${scoreLabel(recentNight.sleepScore)}` : recentNight.date === today ? 'cette nuit' : 'nuit dernière'}
      onClick={() => nav('/recovery')} />)

  const steps = healthOn(db.health, clientId, today)?.steps
  const goal = stepGoalOf(db, clientId)
  if (steps !== undefined) tiles.push(
    <Tile key="pas" icon="steps" label="Pas" color={STEPS} value={fmtSteps(steps)}
      progress={goal ? steps / goal : undefined} sub="aujourd'hui" onClick={() => nav('/recovery')} />)

  if (usesNutrition(db, clientId)) {
    const target = targetFor(db, clientId, today, today).target
    const eaten = totalOf(nutritionDayOf(db, clientId, today)?.entries ?? [])
    tiles.push(
      <Tile key="diete" icon="flame" label="Diète" color={DIET} value={Math.round(eaten.kcal).toLocaleString('fr-FR')}
        sub={target ? `sur ${target.kcal.toLocaleString('fr-FR')} kcal` : 'kcal'} onClick={() => nav('/diete')} />)
  }

  if (usesWeight(db, clientId)) {
    const s = summarize(weightsOf(db.weights, clientId), today)
    tiles.push(
      <Tile key="poids" icon="scale" label="Poids" color={WEIGHT} value={s.last ? fmtKg(s.last.kg) : '—'}
        sub={!s.last ? 'pas encore de pesée' : s.last.date !== today ? `à peser · dernière ${s.last.date === addDays(today, -1) ? 'hier' : shortDate(s.last.date)}` : s.delta7 !== undefined ? `${fmtDelta(s.delta7)} en 7 jours` : 'aujourd\'hui'}
        onClick={() => nav('/poids')} />)
  }

  if (!tiles.length) return null
  return (<>
    <SectionTitle>Ma journée</SectionTitle>
    {/* Nombre impair de tuiles : la dernière prend toute la largeur, pas de trou. */}
    <div className="grid grid-cols-2 gap-2.5 [&>*:last-child:nth-child(odd)]:col-span-2">{tiles}</div>
  </>)
}
