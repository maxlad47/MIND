// « Mon accompagnement » : pour chaque sport, MIND m'accompagne, mes propres séances, ou je n'en fais pas.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { coachingOf, isLibre, type Coaching } from '@/engine/libre'
import { runGoalLabel } from '@/engine/running'
import type { Program, Questionnaire, Sport } from '@/engine/types'
import { prettyDate } from '@/engine/utils'
import { setCoaching } from '@/lib/store'
import { Button, Group, Icon, Row, RowIcon, Sheet, toast } from './kit'

const SPORT_LABEL: Record<Sport, string> = { muscu: 'Musculation', course: 'Course à pied' }
const SPORT_WORD: Record<Sport, string> = { muscu: 'muscu', course: 'course' }
const GOAL: Record<Questionnaire['strength']['goal'], string> = { hypertrophie: 'hypertrophie', force: 'force', mixte: 'powerbuilding' }
export const COACHING_LABEL: Record<Coaching, string> = { mind: 'MIND m\'accompagne', libre: 'Mes propres séances', non: 'Je n\'en fais pas' }

/** Accompagnement d'un sport, en une ligne (pour le profil, la fiche client, la liste des comptes). */
export function coachingLine(program: Program, sport: Sport): string {
  const c = coachingOf(program.q)[sport]
  if (c !== 'mind') return COACHING_LABEL[c]
  const q = program.q
  if (sport === 'muscu') return `${COACHING_LABEL.mind} · ${q.muscuSessions} séance${q.muscuSessions > 1 ? 's' : ''} · ${GOAL[q.strength.goal]}`
  return `${COACHING_LABEL.mind} · ${runGoalLabel(q.run)}${program.raceDate ? ` le ${prettyDate(program.raceDate)}` : ''}`
}

/** Résumé court pour les listes : « Course MIND + muscu libre », « Mode libre »… */
export function coachingSummary(program: Program): string {
  const c = coachingOf(program.q)
  if (isLibre(program) && c.course !== 'mind') return 'Mode libre'
  const part = (s: Sport) => (c[s] === 'mind' ? `${SPORT_WORD[s]} MIND` : c[s] === 'libre' ? `${SPORT_WORD[s]} libre` : '')
  const order: Sport[] = c.course === 'mind' && c.muscu !== 'mind' ? ['course', 'muscu'] : ['muscu', 'course']
  const txt = order.map(part).filter(Boolean).join(' + ')
  return txt[0].toUpperCase() + txt.slice(1)
}

/**
 * Groupe « Mon accompagnement ». Passer un sport sous MIND ouvre le formulaire (MIND a besoin des réponses) ;
 * « mes propres séances » et « je n'en fais pas » s'appliquent tout de suite, après confirmation.
 */
export function CoachingGroup({ program, clientId, self }: { program: Program; clientId: string; self: boolean }) {
  const nav = useNavigate()
  const [sport, setSport] = useState<Sport | null>(null)
  const [pick, setPick] = useState<Coaching | null>(null)
  const c = coachingOf(program.q)
  const close = () => { setSport(null); setPick(null) }
  const formUrl = (s: Sport) => `/onboarding?edit=1&mind=${s}${self ? '' : `&client=${clientId}`}`

  const choose = (s: Sport, v: Coaching) => {
    if (v === c[s]) { close(); return }
    if (v === 'mind') { close(); nav(formUrl(s)); return }
    setPick(v)
  }
  const apply = (fromCurrent: boolean) => {
    if (!sport || !pick || pick === 'mind') return
    const p = setCoaching(clientId, sport, pick, { fromCurrent })
    const s = sport
    const v = pick
    close()
    if (!p) return
    toast(v === 'libre' ? `${SPORT_LABEL[s]} : tes propres séances` : `${SPORT_LABEL[s]} retirée du programme`)
    if (v === 'libre' && self) nav('/app/sessions')
  }

  const other = (s: Sport): Sport => (s === 'muscu' ? 'course' : 'muscu')
  // « je n'en fais pas » : seulement si l'autre sport reste accompagné par MIND (sinon c'est le mode libre, qui garde les deux)
  const options = (s: Sport): Coaching[] => (c[other(s)] === 'mind' || c[s] === 'non' ? ['mind', 'libre', 'non'] : ['mind', 'libre'])
  const keepsOther = sport && c[other(sport)] === 'mind'
  const fromMind = sport === 'muscu' && c.muscu === 'mind' // « partir de mon programme actuel » : un modèle par séance MIND

  return (
    <>
      <Group header={self ? 'Mon accompagnement' : 'Accompagnement'} footer={`Pour qu'un sport passe sous MIND, quelques questions suffisent. ${self ? 'Ton' : 'Son'} historique est toujours conservé.`}>
        {(['muscu', 'course'] as const).map((s) => (
          <Row key={s} onClick={() => setSport(s)}>
            <RowIcon name={s === 'muscu' ? 'target' : 'steps'} color={s === 'muscu' ? 'var(--muscu)' : 'var(--course)'} />
            <div className="flex-1 min-w-0"><div className="font-semibold">{SPORT_LABEL[s]}</div><div className="text-[13px] text-muted truncate">{coachingLine(program, s)}</div></div>
            <Icon name="chevron" size={18} color="var(--faint)" />
          </Row>
        ))}
      </Group>

      <Sheet open={!!sport} onClose={close} title={sport ? SPORT_LABEL[sport] : ''}>
        {sport && !pick && (
          <div className="flex flex-col gap-2">
            {options(sport).map((v) => (
              <button key={v} onClick={() => choose(sport, v)} aria-pressed={c[sport] === v}
                className="tap flex items-center gap-3 rounded-[18px] px-4 min-h-[64px] text-left bg-surface2"
                style={c[sport] === v ? { boxShadow: `inset 0 0 0 2px ${sport === 'muscu' ? 'var(--muscu)' : 'var(--course)'}` } : undefined}>
                <span className="w-9 flex justify-center" style={{ color: sport === 'muscu' ? 'var(--muscu)' : 'var(--course)' }}>
                  {v === 'mind' ? <Icon name="sparkle" /> : v === 'libre' ? <Icon name="edit" /> : <Icon name="x" />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block font-bold">{COACHING_LABEL[v]}</span>
                  <span className="block text-[13px] text-muted leading-snug">
                    {v === 'mind' ? (c[sport] === 'mind' ? 'Programme actuel' : 'Quelques questions, puis MIND crée le programme')
                      : v === 'libre' ? (self ? 'Tu crées tes séances et tu les places dans ta semaine' : 'Ses propres séances, placées dans sa semaine')
                        : 'Rien de prévu pour ce sport'}
                  </span>
                </span>
                {c[sport] === v && <Icon name="check" size={18} strokeWidth={2.6} />}
              </button>
            ))}
          </div>
        )}
        {sport && pick && (
          <div className="flex flex-col gap-3">
            <p className="text-[14.5px] text-muted leading-snug">
              {!self
                ? (pick === 'libre'
                  ? `MIND ne génère plus sa ${SPORT_WORD[sport]} : ses propres séances, dans « Mes séances ».${keepsOther ? ` Son plan de ${SPORT_WORD[other(sport)]} MIND est gardé.` : ''} Son historique est conservé.`
                  : `Ses séances de ${SPORT_WORD[sport]} à venir sont retirées du programme. Son historique est conservé.`)
                : pick === 'libre'
                  ? `MIND ne génère plus ta ${SPORT_WORD[sport]} : tu crées tes séances, tu les places dans ta semaine et tu notes tes ${sport === 'muscu' ? 'charges' : 'sorties'}.${keepsOther ? ` Ton plan de ${SPORT_WORD[other(sport)]} MIND est gardé ; MIND te prévient si une de tes séances le gêne.` : ''} Ton historique est conservé.`
                  : `Tes séances de ${SPORT_WORD[sport]} à venir sont retirées de ton programme. Ton historique est conservé.`}
            </p>
            {pick === 'libre' && fromMind ? (<>
              <Button full color="var(--muscu)" onClick={() => apply(true)}>{self ? 'Partir de mon programme actuel' : 'Partir de son programme actuel'}</Button>
              <Button full variant="secondary" onClick={() => apply(false)}>Partir de zéro</Button>
            </>) : (
              <Button full color={sport === 'muscu' ? 'var(--muscu)' : 'var(--course)'} onClick={() => apply(true)}>Confirmer</Button>
            )}
            <Button full variant="ghost" onClick={() => setPick(null)}>Retour</Button>
          </div>
        )}
      </Sheet>
    </>
  )
}

