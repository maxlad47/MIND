import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { isLibre } from '@/engine/libre'
import { deleteMyAccountLocal, exportMyData, googleLinkOf, programOf, questionnaireOf, resetDB, stepGoalOf, setSuggestLoads, switchToLibre, updateProfile, useDB } from '@/lib/store'
import { signOut } from '@/lib/auth'
import { deleteMyAccountRemote } from '@/lib/remote'
import { unlinkGoogleHealth } from '@/lib/garmin'
import { CONTROLLER, legalUrl } from './Consent'
import { REMOTE } from '@/lib/supabase'
import { ensureSeed } from '@/lib/seed'
import { isIOS, isStandalone, pushState, requestPush, testNotification } from '@/lib/push'
import { DAY_NAMES, prettyDate, todayISO } from '@/engine/utils'
import { Button, Card, Cover, Group, Icon, Page, Row, RowIcon, Sheet, Toggle, spring, toast } from '@/ui/kit'
import { adminUsers } from './Admin'
import { motion } from 'framer-motion'
import { setLook, useLook, type Look } from '@/ui/look'
import { runGoalLabel } from '@/engine/running'
import { setRestAuto, setRestSound, useRest } from '@/lib/rest'
import { WatchGroup } from '@/ui/watch'
import { WeightGroup } from '@/ui/weight'
import { NutritionGroup } from '@/ui/nutrition'
import { StepGoalSheet } from '@/ui/recovery'
import { lastNight } from '@/engine/recovery'
import { fmtSleep, fmtSteps } from '@/engine/runs'
import { recordsSummary } from '@/ui/records'
import { applyUpdate, checkForUpdate, useUpdate, versionLabel } from '@/lib/update'

function InstallGuide({ open, onClose, onGranted }: { open: boolean; onClose: () => void; onGranted: () => void }) {
  const standalone = isStandalone()
  const steps = [
    ['Ouvre MIND dans Safari', 'Les notifications iPhone fonctionnent uniquement depuis l\'écran d\'accueil (iOS 16.4 ou plus).'],
    ['Touche le bouton Partager', 'L\'icône carrée avec une flèche vers le haut, en bas de Safari.'],
    ['« Sur l\'écran d\'accueil »', 'Fais défiler la liste, puis touche « Ajouter ».'],
    ['Ouvre MIND depuis l\'écran d\'accueil', 'Reviens ici et autorise les notifications.'],
  ]
  return (
    <Sheet open={open} onClose={onClose} title="Activer les rappels" tall>
      <div className="flex flex-col gap-3">
        {steps.map(([t, s], i) => (
          <div key={i} className="flex gap-3.5 bg-surface2 rounded-[18px] p-3.5">
            <div className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-white shrink-0" style={{ background: 'linear-gradient(135deg,var(--muscu),#FF9F0A)' }}>{i + 1}</div>
            <div><div className="font-semibold">{t}</div><div className="text-[14px] text-muted">{s}</div></div>
          </div>
        ))}
        {isIOS() && !standalone && <p className="text-[14px]" style={{ color: '#FF9F0A' }}>MIND n'est pas encore installée sur ton écran d'accueil : suis les étapes ci-dessus, puis reviens ici.</p>}
        <Button full onClick={async () => {
          const r = await requestPush()
          if (r === 'granted') { onGranted(); onClose(); toast('Notifications activées'); testNotification() }
          else if (r === 'unsupported') toast('Ton navigateur ne gère pas les notifications.')
          else toast('Autorisation refusée : tu peux la changer dans les réglages.')
        }}>Autoriser les notifications</Button>
      </div>
    </Sheet>
  )
}

export function ProfileView({ userId }: { userId: string }) {
  const db = useDB()
  const look = useLook()
  const nav = useNavigate()
  const me = db.profiles.find((p) => p.id === userId)!
  const q = questionnaireOf(db, userId)
  const program = programOf(db, userId)
  const [guide, setGuide] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [goalSheet, setGoalSheet] = useState(false)
  const night = lastNight(db.health, userId, todayISO())
  const stepGoal = stepGoalOf(db, userId)
  const { sound, auto } = useRest()
  const libre = isLibre(program)
  const edits = db.edits.filter((e) => e.clientId === userId).slice(0, 12)

  return (
    <div>
      <Cover seed={'profile-' + me.id} sports={me.role === 'coach' ? ['muscu', 'course'] : (program?.type === 'course' ? ['course'] : program?.type === 'mixte' ? ['muscu', 'course'] : ['muscu'])} className="rounded-[26px] mb-6" style={{ boxShadow: 'var(--shadow-cover)' }}>
        <div className="p-5 flex items-center gap-4 text-white min-h-[116px]">
          <div className="w-[68px] h-[68px] rounded-full glass-light border border-white/30 flex items-center justify-center text-[30px] font-extrabold shrink-0">{me.firstName[0]?.toUpperCase()}</div>
          <div className="min-w-0"><div className="text-[26px] leading-tight font-extrabold tracking-tight">{me.firstName}</div><div className="text-[14px] opacity-90 truncate">{me.email}</div>
            {me.role === 'coach' && <span className="inline-block mt-1.5 rounded-full glass-dark px-2.5 py-0.5 text-[12px] font-bold">Admin</span>}</div>
        </div>
      </Cover>

      {me.role === 'coach' && <AdminGroup userId={userId} />}

      {program && q && libre && (<>
        <Group header="Mon carnet" footer="Désactivées, aucune charge cible n'est affichée. Activées, MIND propose ta prochaine charge (double progression) d'après ta dernière performance.">
          <Row><RowIcon name="bolt" color="#FF9F0A" /><div className="flex-1"><div className="font-semibold">Suggestions de charge</div><div className="text-[13px] text-muted">{program.libre?.suggestLoads ? 'Activées' : 'Désactivées'}</div></div>
            <Toggle checked={!!program.libre?.suggestLoads} label="Suggestions de charge" onChange={() => setSuggestLoads(program.id, !program.libre?.suggestLoads)} /></Row>
          <Row onClick={() => nav(`/onboarding?edit=1`)}><RowIcon name="edit" color="var(--accent)" /><div className="flex-1"><div className="font-semibold">Modifier mon formulaire</div><div className="text-[13px] text-muted">{program.type === 'mixte' ? `Muscu libre + plan de course MIND (${runGoalLabel(q.run)})` : 'Plan de course MIND ou tes propres séances de course'}</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
        </Group>
        <Group header="Mode" footer="Ton historique de séances et de charges est conservé dans les deux sens.">
          <Row onClick={() => nav('/onboarding?edit=1&switch=genere')}><RowIcon name="sparkle" color="var(--muscu)" /><div className="flex-1"><div className="font-semibold">Passer à un programme MIND</div><div className="text-[13px] text-muted">MIND crée ton programme</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
        </Group>
      </>)}
      {program && q && !libre && (<>
        <Group header="Mon programme" footer="Modifier le formulaire régénère la suite du programme en gardant ton historique.">
          <Row><RowIcon name="target" color="var(--muscu)" /><div className="flex-1"><div className="font-semibold">{program.type === 'muscu' ? 'Musculation' : program.type === 'course' ? 'Course à pied' : 'Musculation + course'}</div>
            <div className="text-[13px] text-muted">{program.type !== 'course' ? `${q.muscuSessions} séances de muscu · ${q.strength.goal}` : ''}{program.type === 'mixte' ? ' · ' : ''}{program.type !== 'muscu' ? `${runGoalLabel(q.run)}${program.raceDate ? ` le ${prettyDate(program.raceDate)}` : ''}` : ''}</div></div></Row>
          <Row onClick={() => nav(`/onboarding?edit=1`)}><RowIcon name="edit" color="var(--accent)" /><div className="flex-1 font-semibold">Modifier mon formulaire</div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
        </Group>
        {program.type !== 'course' && <Group header="Mode" footer="Tu suis déjà ton propre programme ? MIND peut devenir ton carnet d'entraînement. Ton historique est conservé.">
          <Row onClick={() => setSwitching(true)}><RowIcon name="edit" color="var(--muscu)" /><div className="flex-1"><div className="font-semibold">Passer en mode libre</div><div className="text-[13px] text-muted">J'ai déjà mon programme de musculation</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
        </Group>}
      </>)}

      <Group header="Performances">
        <Row onClick={() => nav('/records')}><RowIcon name="trophy" color="#FF9F0A" /><div className="flex-1 min-w-0"><div className="font-semibold">Records</div><div className="text-[13px] text-muted truncate">{recordsSummary(db, userId)}</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
      </Group>

      <Group header="Santé" footer="Sommeil et pas viennent de ta montre (Garmin ou Fitbit).">
        <Row onClick={() => nav('/recovery')}><RowIcon name="moon" color="var(--sleep)" /><div className="flex-1 min-w-0"><div className="font-semibold">Récupération</div><div className="text-[13px] text-muted truncate">{night ? `Sommeil et pas · dernière nuit ${fmtSleep(night.sleepMinutes!)}` : 'Sommeil et pas'}</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
        <Row onClick={() => setGoalSheet(true)}><RowIcon name="steps" color="var(--steps)" /><div className="flex-1 min-w-0"><div className="font-semibold">Objectif de pas</div><div className="text-[13px] text-muted">{stepGoal ? `${fmtSteps(stepGoal)} pas par jour` : 'Aucun'}</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
      </Group>

      <NutritionGroup userId={userId} />
      <WeightGroup userId={userId} />

      {(!program || program.type !== 'muscu' || libre || db.importedRuns.some((r) => r.clientId === userId)) && <WatchGroup userId={userId} />}

      <Group header="Minuteur de repos" footer={auto ? 'Le repos démarre tout seul quand tu valides une série, une partie ou un tour. Le son de fin ne retentit que si l\'app est au premier plan.' : 'Active-le pour qu\'un décompte de repos démarre quand tu valides une série.'}>
        <Row>
          <RowIcon name="clock" color="#30D158" />
          <div className="flex-1"><div className="font-semibold">Minuteur automatique</div><div className="text-[13px] text-muted">{auto ? 'Activé' : 'Coupé'}</div></div>
          <Toggle checked={auto} label="Minuteur automatique" onChange={() => setRestAuto(!auto)} />
        </Row>
        {auto && <Row>
          <RowIcon name="bell" color="#FF9F0A" />
          <div className="flex-1"><div className="font-semibold">Son de fin de repos</div><div className="text-[13px] text-muted">{sound ? 'Activé' : 'Coupé'}</div></div>
          <Toggle checked={sound} label="Son de fin de repos" onChange={() => setRestSound(!sound)} />
        </Row>}
      </Group>

      <Group header="Rappels" footer={isIOS() && !isStandalone() ? 'Sur iPhone, ajoute d\'abord MIND à l\'écran d\'accueil.' : undefined}>
        <Row>
          <RowIcon name="bell" color="#FF453A" />
          <div className="flex-1"><div className="font-semibold">Rappel de séance</div><div className="text-[13px] text-muted">Le jour d'une séance</div></div>
          <Toggle checked={me.notifications} label="Rappel de séance"
            onChange={() => { if (me.notifications) updateProfile(me.id, { notifications: false }); else if (pushState() === 'granted') updateProfile(me.id, { notifications: true }); else setGuide(true) }} />
        </Row>
        <Row><RowIcon name="clock" color="#FF9F0A" /><div className="flex-1 font-semibold">Heure du rappel</div>
          <input type="time" value={me.reminderTime} onChange={(e) => updateProfile(me.id, { reminderTime: e.target.value })} className="bg-surface2 rounded-[10px] h-10 px-3 outline-none font-semibold num" /></Row>
        <Row onClick={() => setGuide(true)}><RowIcon name="home" color="#0A84FF" /><div className="flex-1 font-semibold">Ajouter MIND à l'écran d'accueil</div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
      </Group>

      <div className="mb-6">
        <div className="px-4 pb-1.5 text-[13px] uppercase tracking-wide text-muted font-medium">Apparence</div>
        <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Apparence">
          {([['auto', 'Auto'], ['clair', 'Clair'], ['sombre', 'Sombre']] as const).map(([v, label]) => {
            const on = me.theme === v
            const dark = { bg: '#000', bar: '#2c2c2e', line: '#3a3a3c' }, light = { bg: '#f2f2f7', bar: '#fff', line: '#d1d1d6' }
            return (
              <motion.button key={v} role="radio" aria-checked={on} aria-label={label} whileTap={{ scale: 0.96 }} transition={spring} onClick={() => updateProfile(me.id, { theme: v })} className="flex flex-col items-center gap-2 rounded-[18px] bg-surface p-2.5 pb-3" style={{ boxShadow: on ? 'inset 0 0 0 2px var(--accent)' : 'var(--shadow-card)' }}>
                <div className="w-full h-[74px] rounded-[12px] overflow-hidden relative flex" style={{ border: '1px solid var(--sep)' }}>
                  {(v === 'auto' ? [light, dark] : [v === 'clair' ? light : dark]).map((t, i) => (
                    <div key={i} className="flex-1 p-1.5 flex flex-col gap-1" style={{ background: t.bg }}>
                      <div className="h-2 w-2/3 rounded-full" style={{ background: t.line }} />
                      <div className="flex-1 rounded-[5px]" style={{ background: t.bar }} />
                      <div className="h-1.5 rounded-full" style={{ background: i === 0 ? 'var(--accent)' : t.line, width: '40%' }} />
                    </div>
                  ))}
                </div>
                <span className="text-[14px] font-semibold flex items-center gap-1">{on && <span style={{ color: 'var(--accent)' }}><Icon name="check" size={14} strokeWidth={3.2} /></span>}{label}</span>
              </motion.button>
            )
          })}
        </div>
      </div>

      <div className="mb-6">
        <div className="px-4 pb-1.5 text-[13px] uppercase tracking-wide text-muted font-medium">Thème</div>
        <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Thème de l'interface">
          {([['t1', 'Thème 1', 'bleu, ciel, orange', ['#01598C', '#A9CEE7', '#F76926']], ['t2', 'Thème 2', 'bleu ciel, blanc, rose', ['#0593C6', '#FCFFFF', '#D83995']]] as [Look, string, string, string[]][]).map(([v, label, sub, cols]) => {
            const on = look === v
            const t1 = v === 't1'
            return (
              <motion.button key={v} role="radio" aria-checked={on} aria-label={label} whileTap={{ scale: 0.96 }} transition={spring} onClick={() => setLook(v)} className="flex flex-col items-center gap-2 rounded-[18px] bg-surface p-2.5 pb-3" style={{ boxShadow: on ? 'inset 0 0 0 2px var(--accent)' : 'var(--shadow-card)' }}>
                <div className="w-full h-[74px] overflow-hidden relative flex flex-col justify-between p-2" style={{ borderRadius: 9, background: t1 ? `radial-gradient(ellipse 70% 18% at 60% 40%, ${cols[1]}88, transparent 70%), ${cols[0]}` : `radial-gradient(ellipse 60% 40% at 70% 20%, #7FD3F5, transparent 70%), ${cols[0]}` }}>
                  {t1 ? (<>
                    <div className="absolute left-[-10%] top-[60%] h-[6px] w-[75%] rounded-full" style={{ background: cols[2], filter: 'blur(3px)', opacity: 0.9 }} />
                    <span className="relative text-left text-[18px] leading-none font-black italic tracking-tight" style={{ color: cols[2] }}>pace</span>
                    <span className="relative self-start text-[7px] font-bold italic tracking-[0.3em]" style={{ color: cols[1] }}>RUN CLUB</span>
                  </>) : (<>
                    <div className="absolute left-[-5%] top-[38%] h-[8px] w-[70%] rounded-full" style={{ background: cols[2], filter: 'blur(3px)', opacity: 0.95 }} />
                    <div className="absolute left-[20%] top-[52%] h-[3px] w-[45%] rounded-full" style={{ background: cols[1], filter: 'blur(1.5px)', opacity: 0.8 }} />
                    <span className="relative self-start h-[14px] pl-0.5 pr-2 rounded-full text-[7.5px] font-bold flex items-center gap-1" style={{ background: cols[1], color: '#0B2430' }}><span className="w-3 h-2.5 rounded-full" style={{ background: cols[2] }} />Go</span>
                    <span className="relative text-left text-[22px] leading-none font-extrabold" style={{ color: cols[1], letterSpacing: '-0.06em' }}>mind</span>
                  </>)}
                </div>
                <span className="text-[14px] font-semibold flex items-center gap-1">{on && <span style={{ color: 'var(--accent)' }}><Icon name="check" size={14} strokeWidth={3.2} /></span>}{label}</span>
                <span className="text-[11.5px] text-muted -mt-1.5 leading-tight">{sub}</span>
              </motion.button>
            )
          })}
        </div>
      </div>

      {edits.length > 0 && (
        <Group header="Historique des modifications">
          {edits.map((e) => (
            <Row key={e.id}><div className="flex-1"><div className="text-[14.5px]">{e.text}</div>
              <div className="text-[12px] text-muted">{e.byName} ({e.by === 'coach' ? 'admin' : 'toi'}) · {new Date(e.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</div></div></Row>
          ))}
        </Group>
      )}

      <UpdateGroup />
      <MyDataGroup userId={userId} />

      <Group>
        <Row onClick={async () => { await signOut(); nav('/') }}><RowIcon name="logout" color="#FF453A" /><div className="flex-1 font-semibold" style={{ color: '#FF453A' }}>Se déconnecter</div></Row>
        {!REMOTE && (        <Row onClick={() => { if (confirm('Réinitialiser toutes les données locales et recréer la démo ?')) { resetDB(); ensureSeed(); nav('/') } }}><RowIcon name="refresh" color="#8E8E93" /><div className="flex-1 text-muted">Réinitialiser les données de démo</div></Row>)}
      </Group>
      <p className="text-center text-[12px] text-faint pb-4">MIND · mode local · les données restent sur cet appareil</p>
      <Sheet open={switching} onClose={() => setSwitching(false)} title="Passer en mode libre">
        <div className="flex flex-col gap-3">
          <p className="text-[14.5px] text-muted leading-snug">MIND ne génère plus ta musculation : tu crées tes séances, tu les places dans ta semaine et tu notes tes charges. Ton plan de course MIND éventuel est conservé. Ton historique aussi.</p>
          <Button full color="var(--muscu)" onClick={() => { switchToLibre(userId, true); setSwitching(false); toast('Mode libre activé'); nav('/app/sessions') }}>Partir de mon programme actuel</Button>
          <Button full variant="secondary" onClick={() => { switchToLibre(userId, false); setSwitching(false); toast('Mode libre activé'); nav('/app/sessions') }}>Partir de zéro</Button>
        </div>
      </Sheet>
      <StepGoalSheet open={goalSheet} onClose={() => setGoalSheet(false)} clientId={userId} />
      <InstallGuide open={guide} onClose={() => setGuide(false)} onGranted={() => updateProfile(me.id, { notifications: true })} />
    </div>
  )
}

/** Partie admin, visible seulement par le compte administrateur : une ligne qui ouvre la liste des comptes. */
function AdminGroup({ userId }: { userId: string }) {
  const db = useDB()
  const nav = useNavigate()
  const users = adminUsers(db, userId)
  return (
    <Group header="Administration" footer="Voir un compte, modifier son programme ou son formulaire, le passer en mode libre ou le supprimer.">
      <Row onClick={() => nav('/admin')}><RowIcon name="users" color="var(--accent)" /><div className="flex-1 min-w-0"><div className="font-semibold">Utilisateurs</div><div className="text-[13px] text-muted truncate">{users.length ? `${users.length} compte${users.length > 1 ? 's' : ''}` : 'Aucun autre compte'}{REMOTE ? " · code d'invitation" : ''}</div></div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
    </Group>
  )
}

/** « Mes données » : exporter tout (JSON) et, pour un client, supprimer son compte lui-même. */
function MyDataGroup({ userId }: { userId: string }) {
  const db = useDB()
  const nav = useNavigate()
  const me = db.profiles.find((p) => p.id === userId)!
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)

  const onExport = async () => {
    const json = JSON.stringify(exportMyData(db, userId), null, 2)
    const name = `mind-mes-donnees-${todayISO()}.json`
    const blob = new Blob([json], { type: 'application/json' })
    const download = () => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob); a.download = name
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    }
    const file = new File([blob], name, { type: 'application/json' })
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }) } catch (e) { if ((e as Error).name !== 'AbortError') download() }
    } else download()
  }

  const onDelete = async () => {
    setBusy(true)
    if (REMOTE && googleLinkOf(db, userId)) await unlinkGoogleHealth().catch(() => undefined) // retire aussi l'accès chez Google
    const r = REMOTE ? await deleteMyAccountRemote() : { ok: deleteMyAccountLocal(), error: 'Suppression impossible.' }
    setBusy(false)
    if (!r.ok) { toast(r.error ?? 'Suppression impossible.'); return }
    setDeleting(false)
    toast('Compte supprimé')
    nav('/', { replace: true })
  }

  return (<>
    <Group header="Mes données" footer={me.role === 'client' ? `L'export contient tout ce que MIND garde sur toi, dans un fichier lisible (JSON). Supprimer ton compte retire aussi ton accord. Responsable de tes données : ${CONTROLLER}.` : undefined}>
      <Row onClick={() => void onExport()}><RowIcon name="share" color="#0A84FF" /><div className="flex-1 font-semibold">Exporter mes données</div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
      <Row onClick={() => window.open(legalUrl('confidentialite'), '_blank')}><RowIcon name="alert" color="#8E8E93" /><div className="flex-1 font-semibold">Politique de confidentialité</div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
      <Row onClick={() => window.open(legalUrl('conditions'), '_blank')}><RowIcon name="edit" color="#8E8E93" /><div className="flex-1 font-semibold">Conditions d'utilisation</div><Icon name="chevron" size={18} color="var(--faint)" /></Row>
      {me.role === 'client' && (
        <Row onClick={() => setDeleting(true)}><RowIcon name="trash" color="#FF453A" /><div className="flex-1 font-semibold" style={{ color: '#FF453A' }}>Supprimer mon compte</div></Row>
      )}
    </Group>
    <Sheet open={deleting} onClose={() => { if (!busy) setDeleting(false) }} title="Supprimer mon compte ?">
      <div className="flex flex-col gap-3">
        <p className="text-[14.5px] text-muted leading-snug">Ton compte ({me.email}) et toutes tes données sont effacés définitivement : formulaire, programmes, séances, charges, commentaires, sorties, poids, diète, et données de montre (Garmin, Google Health). Impossible de revenir en arrière.</p>
        <p className="text-[13px] text-muted leading-snug">Pense à exporter tes données avant si tu veux les garder. Si tu as créé une clé Garmin personnelle, supprime-la aussi dans Garmin Connect.</p>
        <Button full variant="danger" disabled={busy} onClick={() => void onDelete()}>{busy ? 'Suppression…' : 'Supprimer définitivement'}</Button>
        <Button full variant="secondary" disabled={busy} onClick={() => setDeleting(false)}>Annuler</Button>
      </div>
    </Sheet>
  </>)
}

/** Version installée + « Rechercher une mise à jour » (le bandeau s'affiche aussi tout seul quand une version sort). */
function UpdateGroup() {
  const { available, applying } = useUpdate()
  const [checking, setChecking] = useState(false)
  const label = versionLabel()
  const onTap = async () => {
    if (available) return void applyUpdate()
    setChecking(true)
    const found = await checkForUpdate()
    setChecking(false)
    if (!found) toast('MIND est à jour')
  }
  return (
    <Group header="Application">
      <Row onClick={applying || checking ? undefined : () => void onTap()}>
        <RowIcon name={available ? 'sparkle' : 'refresh'} color={available ? 'var(--accent)' : '#8E8E93'} />
        <div className="flex-1 min-w-0">
          <div className="font-semibold">{available ? 'Installer la nouvelle version' : 'Rechercher une mise à jour'}</div>
          <div className="text-[13px] text-muted">{applying ? 'Mise à jour…' : checking ? 'Recherche…' : available ? 'Une nouvelle version de MIND est disponible' : label ? `Version du ${label}` : 'Version de développement'}</div>
        </div>
        {available && <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: 'var(--accent)' }} />}
      </Row>
    </Group>
  )
}

export default function ProfilePage({ userId }: { userId: string }) {
  return <Page title="Profil"><ProfileView userId={userId} /></Page>
}
