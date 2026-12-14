// Jour de course : stratégie (allure par tronçon, gels, boisson) et check-list de la veille.
import { DIST_LABEL } from '@/engine/running'
import { racePaceOf, raceStrategy } from '@/engine/race'
import type { Program } from '@/engine/types'
import { fmtPace } from '@/engine/utils'
import { Card, Icon } from '@/ui/kit'

export function RaceChecklist({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-col gap-1.5 mt-2">
      {items.map((c) => <li key={c} className="flex gap-2 text-[14.5px] leading-snug"><span className="text-muted mt-0.5"><Icon name="check" size={15} strokeWidth={2.6} /></span><span>{c}</span></li>)}
    </ul>
  )
}

export function RaceStrategyCard({ program }: { program: Program }) {
  const pace = racePaceOf(program)
  if (!pace) return null
  const st = raceStrategy(program.q.run.distance, pace)
  return (
    <Card className="p-4" data-race-strategy>
      <div className="font-bold text-[17px]">Ta stratégie · {DIST_LABEL[program.q.run.distance]}</div>
      <div className="flex flex-col gap-3 mt-3">
        {st.segments.map((s) => (
          <div key={s.label} className="flex gap-3">
            <div className="w-1 rounded-full shrink-0" style={{ background: 'var(--course)' }} />
            <div className="flex-1">
              <div className="flex items-baseline justify-between gap-2"><span className="font-semibold">{s.label}</span><span className="font-extrabold num">{s.paceSec ? `${fmtPace(s.paceSec)} /km` : 'à la sensation'}</span></div>
              <div className="text-[13.5px] text-muted leading-snug mt-0.5">{s.text}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 text-[14.5px] leading-snug">
        <div className="font-semibold">Ravitaillement</div>
        {st.gels.length > 0 && <div className="mt-0.5">Un gel à {st.gels.map((g) => `${g.minute} min (km ${g.km})`).join(', ')}, avec de l'eau.</div>}
        <div className="text-muted mt-0.5">{st.drink}</div>
      </div>
      <div className="mt-4 font-semibold text-[14.5px]">La veille et le matin</div>
      <RaceChecklist items={st.checklist} />
    </Card>
  )
}
