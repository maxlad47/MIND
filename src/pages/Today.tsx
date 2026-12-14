import { motion } from 'framer-motion'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { allSessions, currentWeek, raceEstimate, weekStats } from '@/engine/adapt'
import { freeSports, isFreeRun, isLibre, planningOf, templatesOf, trainingDays } from '@/engine/libre'
import { DIST_LABEL, hasRaceDate } from '@/engine/running'
import { MISSED_REASONS, type MissedReason, type Program } from '@/engine/types'
import { addDays, diffDays, fmtTime, mondayOf, prettyDate, shortDate, todayISO } from '@/engine/utils'
import { acceptAdaptation, addExtraSession, programOf, setMissedReason, refuseAdaptation, startNextCycle, startRecovery, submitQuestionnaire, useDB } from '@/lib/store'
import { Button, Card, Cover, EmptyState, Icon, Page, SectionTitle, SportBadge, SportIcon, spring, toast } from '@/ui/kit'
import { PendingReviewCards } from '@/ui/runs'
import { RaceChecklist } from '@/ui/race'
import { hasRecovery, racePaceOf, raceStrategy, RECOVERY } from '@/engine/race'
import { DayTiles } from '@/ui/day'
import { BellButton, CheckinSheet, coverSeed, NotificationsSheet, sessionMeta, sessionSubtitle, tintOf, WarningBanner, WeekStrip } from '@/ui/parts'

export function TodayView({ clientId, onboardPath = '/onboarding', onOpenSessions }: { clientId: string; onboardPath?: string; onOpenSessions?: () => void }) {
  const db = useDB()
  const nav = useNavigate()
  const today = todayISO()
  const program = programOf(db, clientId)
  const [checkin, setCheckin] = useState<string | null>(null)

  if (!program) {
    return <EmptyState icon="sparkle" title="Pas encore de programme" text="Réponds à quelques questions et MIND génère ton programme personnalisé tout de suite."
      action={<Button onClick={() => nav(onboardPath)}>Créer mon programme</Button>} />
  }

  const libre = isLibre(program)
  const openSessions = onOpenSessions ?? (() => nav('/app/sessions'))
  if (libre && (program.libre?.templates.length ?? 0) === 0 && program.type === 'muscu') {
    return <EmptyState icon="program" color="var(--muscu)" title="Crée ta première séance" text="Tu suis déjà ton programme : ajoute tes séances (ex. Push, Pull, Legs), puis place-les dans ta semaine."
      action={<Button color="var(--muscu)" onClick={openSessions}>Créer ma première séance</Button>} />
  }

  const week = currentWeek(program, today)
  const all = allSessions(program).filter((s) => s.status !== 'sautee')
  const todays = all.filter((s) => s.date === today).sort((a, b) => (a.slot === 'am' ? -1 : 1) - (b.slot === 'am' ? -1 : 1))
  const upcoming = all.filter((s) => s.date > today && s.status === 'prevue').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8)
  const pending = db.adaptations.filter((a) => a.programId === program.id && a.status === 'propose')
  const lastComment = [...db.comments].filter((c) => c.clientId === clientId && c.authorRole === 'coach').sort((a, b) => b.at.localeCompare(a.at))[0]
  const total = program.weeks.length
  const finished = today > addDays(program.weeks[total - 1].startDate, 6)
  const stats = weekStats(program, week.n)
  // course datée passée, récupération pas encore ajoutée : on la propose pendant les jours qu'elle couvrirait
  const raceDone = !libre && program.type !== 'muscu' && !!program.raceDate && today > program.raceDate
    && today <= addDays(program.raceDate, RECOVERY[program.q.run.distance].days) && !hasRecovery(program)

  const begin = (sid: string, s: typeof todays[number]) => {
    if (s.sport === 'muscu' && s.status === 'prevue' && !db.checkins.some((c) => c.sessionId === sid)) setCheckin(sid)
    else nav(`/session/${sid}`)
  }

  const finishGoal = () => {
    const q = { ...program.q, run: { ...program.q.run, objective: 'finir' as const, targetSeconds: undefined } }
    submitQuestionnaire(clientId, q)
    toast('Objectif passé en « Finir »')
  }

  return (
    <>
      <div className="flex items-baseline justify-between gap-3 -mt-1 mb-1.5">
        <div className="text-[14px] font-semibold text-muted truncate">{libre ? `Semaine du ${shortDate(week.startDate)}` : `Semaine ${week.n} sur ${total} · ${week.phase}${week.light ? ' · allégée' : ''}`}</div>
        {stats.planned > 0 && <div className="text-[14px] font-semibold num shrink-0" style={{ color: stats.done >= stats.planned ? 'var(--ok)' : 'var(--text)' }}>{stats.done}/{stats.planned} faites</div>}
      </div>
      <div className="mb-5"><WeekStrip start={week.startDate} sessions={week.sessions} today={today} onOpen={(id) => nav(`/session/${id}`)} /></div>

      {/* Séance du jour */}
      {todays.length > 0 ? (
        <div className="flex flex-col gap-4">
          {todays.map((s, i) => (
            <motion.div key={s.id} initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...spring, delay: i * 0.06 }}>
              <Cover seed={coverSeed(s)} sports={[tintOf(s)]} kind={s.kind} className="rounded-[28px]" style={{ height: 300, boxShadow: 'var(--shadow-cover)' }}>
                <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
                  <SportBadge sports={[s.sport]} label={isFreeRun(s) ? 'Sortie libre' : s.extra ? 'Séance en plus' : s.kind === 'renfo' ? 'Renfo coureur' : s.sport === 'muscu' ? 'Musculation' : 'Course'} slot={s.slot ? (s.slot === 'am' ? 'matin' : 'soir') : undefined} />
                  {s.estMinutes > 0 && <div className="rounded-full glass-dark px-3 h-8 flex items-center gap-1.5 text-white text-[13px] font-semibold border border-white/10"><Icon name="clock" size={15} /> {s.estMinutes} min</div>}
                </div>
                <div className="absolute bottom-0 inset-x-0 p-5 text-white">
                  <div className="t-over opacity-80">Aujourd'hui</div>
                  <div className="t-display text-[34px] leading-[1.04] font-extrabold tracking-[-0.025em] mt-1.5" style={{ textShadow: '0 2px 14px rgba(0,0,0,.3)' }}>{s.title}</div>
                  <div className="text-[15px] font-medium opacity-95 mt-1.5">{sessionMeta(s)}</div>
                  <div className="text-[13.5px] opacity-80 line-clamp-1 mt-0.5">{sessionSubtitle(s)}</div>
                  <div className="mt-4 flex gap-2.5">
                    {s.status === 'prevue' && (
                      <motion.button whileTap={{ scale: 0.96 }} transition={spring} className="h-[52px] px-7 rounded-full bg-white text-black font-bold text-[17px] flex items-center gap-2 shadow-lg" onClick={() => begin(s.id, s)}>
                        <Icon name="play" size={18} /> Commencer
                      </motion.button>
                    )}
                    {s.status === 'faite' && <div className="h-[52px] px-5 rounded-full bg-ok text-white font-bold flex items-center gap-2"><Icon name="check" size={18} strokeWidth={3} /> Terminée</div>}
                    {s.status === 'manquee' && <div className="h-[52px] px-5 rounded-full glass-dark text-white font-semibold flex items-center">Manquée</div>}
                    <motion.button whileTap={{ scale: 0.96 }} transition={spring} className="h-[52px] px-5 rounded-full glass-light text-white font-semibold text-[16px] border border-white/20" onClick={() => nav(`/session/${s.id}`)}>Détails</motion.button>
                  </div>
                </div>
              </Cover>
            </motion.div>
          ))}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-[28px] p-6" style={{ background: 'linear-gradient(150deg, color-mix(in srgb, var(--course) 26%, var(--surface)), var(--surface) 70%)', boxShadow: 'var(--shadow-card)' }}>
          <div className="absolute -right-6 -top-6 opacity-20 text-white"><Icon name="moon" size={150} strokeWidth={1.2} /></div>
          <div className="relative">
            <div className="t-over text-muted">Aujourd'hui</div>
            <div className="text-[30px] leading-tight font-extrabold tracking-tight mt-1">Jour de repos</div>
            <p className="text-muted text-[15px] mt-1.5 max-w-[260px]">Ton corps progresse pendant la récupération. Profites-en.</p>
          </div>
        </div>
      )}


      <div className="mt-4" />
      <PendingReviewCards program={program} />
      <MissedCard program={program} />
      <RaceEveCard program={program} />
      <RaceCard program={program} />

      {!libre && freeSports(program).map((sp) => program.libre && templatesOf(program.libre, sp).length === 0 && (
        <Card key={sp} className="p-4 mb-4" style={{ background: `color-mix(in srgb, var(--${sp}) 13%, var(--surface))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, var(--${sp}) 30%, transparent)` }}>
          <div className="flex gap-3"><span style={{ color: `var(--${sp})` }}><SportIcon sport={sp} size={22} /></span>
            <div className="flex-1"><div className="font-bold">{sp === 'muscu' ? 'Tes séances de muscu' : 'Tes séances de course'}</div>
              <p className="text-[14px] text-muted mt-0.5 leading-snug">{sp === 'muscu' ? 'MIND s\'occupe de ta course. Crée tes séances de muscu et place-les dans ta semaine : MIND te prévient si l\'une d\'elles gêne ta sortie longue ou ton fractionné.' : 'MIND s\'occupe de ta muscu. Crée tes séances de course et place-les dans ta semaine : MIND te prévient si l\'une d\'elles gêne une grosse séance de jambes.'}</p>
              <div className="mt-3"><Button small color={`var(--${sp})`} onClick={openSessions}>Créer mes séances</Button></div></div></div>
        </Card>
      ))}

      {program.libre && freeSports(program).some((sp) => templatesOf(program.libre!, sp).length > 0 && trainingDays(planningOf(program.libre!, sp)).length === 0) && (
        <Card className="p-4 mb-4" style={{ background: 'color-mix(in srgb, var(--muscu) 13%, var(--surface))', boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--muscu) 30%, transparent)' }}>
          <div className="flex gap-3"><span style={{ color: 'var(--muscu)' }}><Icon name="calendar" /></span>
            <div className="flex-1"><div className="font-bold">Règle ton planning</div><p className="text-[14px] text-muted mt-0.5 leading-snug">Choisis tes jours d'entraînement pour que tes séances apparaissent ici.</p>
              <div className="mt-3"><Button small color="var(--muscu)" onClick={openSessions}>Régler mon planning</Button></div></div></div>
        </Card>
      )}

      <WarningBanner program={program} onFinish={finishGoal} onChangeGoal={() => nav('/onboarding?edit=1')} />

      {pending.map((a) => (
        <Card key={a.id} className="p-4 mb-3" style={{ background: 'color-mix(in srgb, var(--accent) 11%, var(--surface))', boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--accent) 26%, transparent)' }}>
          <div className="flex gap-3">
            <div style={{ color: 'var(--accent)' }}><Icon name="sparkle" /></div>
            <div className="flex-1">
              <div className="text-[12px] uppercase tracking-wide text-muted font-semibold">Suggestion</div>
              <div className="text-[15px] font-semibold mt-0.5">{a.text}</div>
              <div className="flex gap-2 mt-3">
                <Button small onClick={() => { acceptAdaptation(a.id); toast('Ajustement appliqué') }}>Accepter</Button>
                <Button small variant="secondary" onClick={() => refuseAdaptation(a.id)}>Refuser</Button>
              </div>
            </div>
          </div>
        </Card>
      ))}

      {raceDone && (
        <Card className="p-4 mb-4" data-race-done>
          <div className="font-bold text-[17px]">Course terminée, bravo !</div>
          <p className="text-muted text-[14px] mt-1 leading-snug">Laisse ton corps récupérer : {RECOVERY[program.q.run.distance].rest} jours sans courir, puis quelques footings courts et très souples, sans fractionné, pendant {RECOVERY[program.q.run.distance].days} jours.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button small color="var(--course)" onClick={() => { startRecovery(clientId); toast('Récupération ajoutée') }}>Ma récupération</Button>
            <Button small variant="secondary" onClick={() => { startNextCycle(clientId); toast('Nouveau cycle prêt') }}>Générer le cycle suivant</Button>
          </div>
        </Card>
      )}

      {finished && !raceDone && !libre && (program.type === 'muscu' || !hasRaceDate(program.q.run) || (!!program.raceDate && today > program.raceDate)) && (
        <Card className="p-4 mb-4">
          <div className="font-bold text-[17px]">Cycle terminé</div>
          <p className="text-muted text-[14px] mt-1">{program.type === 'muscu' ? 'Tu as fini les 8 semaines. Génère le cycle suivant pour continuer à progresser.' : hasRaceDate(program.q.run) ? 'Le cycle suivant entretient ta forme, avec tes allures à jour. Une nouvelle course en vue ? Change ton objectif.' : 'Ton cycle de course est fini. Génère le suivant pour continuer, avec tes allures à jour.'}</p>
          <div className="mt-3 flex flex-wrap gap-2"><Button small onClick={() => { startNextCycle(clientId); toast('Nouveau cycle prêt') }}>Générer le cycle suivant</Button>
            {program.type !== 'muscu' && hasRaceDate(program.q.run) && <Button small variant="secondary" onClick={() => nav('/onboarding?edit=1')}>Nouvel objectif</Button>}</div>
        </Card>
      )}

      {/* muscu MIND + course libre : une sortie à saisir librement (km, temps, ressenti) */}
      {!libre && program.type === 'muscu' && program.weeks.some((w) => w.startDate === mondayOf(today)) && (
        <div className="mt-4"><Button full variant="tinted" color="var(--course)" onClick={() => { const id = addExtraSession(program.id, 'course'); if (id) nav(`/session/${id}`) }}><SportIcon sport="course" size={18} /> Sortie libre</Button></div>
      )}

      <DayTiles clientId={clientId} />

      {upcoming.length > 0 && (<>
        <SectionTitle action={<button className="tap text-[14px] font-semibold px-2 -mx-2 pt-3 -mt-3 pb-3.5 -mb-3" style={{ color: 'var(--accent)' }} onClick={() => nav('/app/program')}>Tout voir</button>}>À venir</SectionTitle>
        <Card className="px-4 py-1">
          {upcoming.slice(0, 3).map((s, i) => {
            const c = tintOf(s) === 'course' ? 'var(--course)' : 'var(--muscu)'
            return (
              <button key={s.id} onClick={() => nav(`/session/${s.id}`)} className={`tap w-full flex items-center gap-3 py-3 text-left ${i ? 'border-t border-sep' : ''}`}>
                <span className="w-10 h-10 rounded-[12px] flex items-center justify-center shrink-0" style={{ background: c }}><SportIcon sport={s.sport} size={19} color={tintOf(s) === 'course' ? 'var(--on-course)' : '#fff'} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-[15.5px] truncate">{s.title}</span>
                  <span className="block text-[13px] text-muted truncate"><span className="cap-first inline-block">{s.date === addDays(today, 1) ? 'demain' : prettyDate(s.date)}</span> · {sessionMeta(s)}</span>
                </span>
                <Icon name="chevron" size={16} color="var(--faint)" />
              </button>
            )
          })}
        </Card>
      </>)}

      {lastComment && (<>
        <SectionTitle>Message de l'équipe MIND</SectionTitle>
        <Card className="p-4" onClick={() => nav(`/session/${lastComment.sessionId}`)}>
          <div className="flex gap-3">
            <Cover seed={'coach' + lastComment.authorName} sports={['muscu', 'course']} scrim={false} className="w-11 h-11 rounded-full shrink-0">
              <div className="absolute inset-0 flex items-center justify-center font-extrabold text-white text-[18px]">{lastComment.authorName[0]}</div>
            </Cover>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2"><span className="font-bold text-[15px]">{lastComment.authorName}</span><span className="text-[12px] text-muted">équipe MIND</span></div>
              <div className="text-[15px] mt-0.5 leading-snug">{lastComment.text}</div>
            </div>
          </div>
        </Card>
      </>)}


      <CheckinSheet open={!!checkin} onClose={() => setCheckin(null)} clientId={clientId} sessionId={checkin ?? ''} onDone={() => { const id = checkin; setCheckin(null); if (id) nav(`/session/${id}`) }} />
    </>
  )
}

/** La veille de la course : check-list, et la stratégie à un toucher. */
function RaceEveCard({ program }: { program: Program }) {
  const nav = useNavigate()
  const tomorrow = addDays(todayISO(), 1)
  const race = allSessions(program).find((s) => s.kind === 'course' && s.date === tomorrow && s.status === 'prevue')
  const pace = race && racePaceOf(program)
  if (!race || !pace) return null
  return (
    <Card className="p-4 mb-4" style={{ background: 'color-mix(in srgb, var(--course) 13%, var(--surface))', boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--course) 30%, transparent)' }}>
      <div className="font-bold text-[17px]">Demain : {race.title}</div>
      <RaceChecklist items={raceStrategy(program.q.run.distance, pace).checklist} />
      <div className="mt-3"><Button small color="var(--course)" onClick={() => nav(`/session/${race.id}`)}>Voir ma stratégie</Button></div>
    </Card>
  )
}

const MISSED_REPLY: Record<MissedReason, string> = {
  malade: 'Noté. Repose-toi : au retour, choisis « Pas top » au check-in pour une séance allégée.',
  douleur: 'Noté. Signale la zone au check-in de ta prochaine séance : MIND l\'adaptera.',
  temps: 'Noté. Les jours serrés, « Pas le temps ? » sur la séance en donne une version courte.',
  fatigue: 'Noté. Si ça dure, choisis « Pas top » au check-in : la séance sera allégée.',
  oubli: 'Noté. Pour ne plus en rater, ajoute tes séances à l\'agenda de ton téléphone (Profil → Agenda).',
}

/** Une séance manquée ces 7 derniers jours : pourquoi ? (une touche, pour le bilan du dimanche) */
function MissedCard({ program }: { program: Program }) {
  const today = todayISO()
  const s = allSessions(program).filter((x) => x.missedOn && x.missedOn >= addDays(today, -7) && !x.missedReason && !x.templateId)
    .sort((a, b) => b.missedOn!.localeCompare(a.missedOn!))[0]
  if (!s) return null
  const day = s.missedOn === addDays(today, -1) ? 'd\'hier' : `du ${prettyDate(s.missedOn!)}`
  return (
    <Card className="p-4 mb-4" data-missed-card>
      <div className="font-bold text-[15.5px] leading-snug">« {s.title} » {day} n'a pas été faite. Pourquoi ?</div>
      <div className="flex flex-wrap gap-2 mt-3">
        {MISSED_REASONS.map((r) => <Button key={r.id} small variant="secondary" onClick={() => { setMissedReason(program.id, s.id, r.id); toast(MISSED_REPLY[r.id]) }}>{r.label}</Button>)}
      </div>
    </Card>
  )
}

/** Objectif de course : chrono estimé aujourd'hui avec la VMA du plan, et son évolution depuis le début. */
function RaceCard({ program }: { program: Program }) {
  const db = useDB()
  const today = todayISO()
  const est = raceEstimate(program, db.adaptations)
  if (!est || (program.raceDate && program.raceDate <= today)) return null
  const days = program.raceDate ? diffDays(today, program.raceDate) : undefined
  const d = est.delta
  const ad = d ? Math.abs(d) : 0
  const deltaTxt = d ? `${d < 0 ? '−' : '+'}${ad >= 60 ? `${Math.round(ad / 60)} min` : `${ad} s`} depuis le début du plan` : undefined
  return (
    <Card className="p-4 mb-4" data-race-card>
      <div className="flex items-center gap-2 text-[13px] font-semibold text-muted">
        <Icon name="target" size={15} /> {DIST_LABEL[est.distance]} · {days !== undefined ? (days === 1 ? 'demain' : `dans ${days} jours`) : 'course test en fin de plan'}
      </div>
      <div className="flex items-end justify-between gap-3 mt-1">
        <div>
          <div className="text-[13px] text-muted">Chrono estimé aujourd'hui</div>
          <div className="text-[30px] leading-tight font-extrabold tracking-tight num" style={{ color: 'var(--course)' }}>{fmtTime(est.seconds)}</div>
        </div>
        <div className="text-right text-[13px] leading-snug pb-1 num">
          {deltaTxt && <div className="font-semibold" style={{ color: d! < 0 ? 'var(--ok)' : 'var(--muted)' }}>{deltaTxt}</div>}
          {program.q.run.objective === 'chrono' && program.q.run.targetSeconds ? <div className="text-muted">objectif {fmtTime(program.q.run.targetSeconds)}</div> : null}
        </div>
      </div>
    </Card>
  )
}

export default function TodayPage({ clientId }: { clientId: string }) {
  const [bell, setBell] = useState(false)
  const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <Page title="Aujourd'hui" subtitle={today.charAt(0).toUpperCase() + today.slice(1)} right={<BellButton userId={clientId} onClick={() => setBell(true)} />}>
      <TodayView clientId={clientId} />
      <NotificationsSheet open={bell} onClose={() => setBell(false)} userId={clientId} />
    </Page>
  )
}

export type { Program }
void mondayOf
