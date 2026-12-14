// Types Garmin / activités importées — partagés entre l'app, le moteur et les Edge Functions (aucune dépendance).

/** Types d'activité de course (les seuls qu'on rattache à une séance). */
export type RunActivityType = 'route' | 'tapis' | 'trail' | 'piste'
export type ActivityType = RunActivityType | 'velo' | 'marche' | 'muscu' | 'autre'
export const RUN_TYPES: RunActivityType[] = ['route', 'tapis', 'trail', 'piste']
export const isRunType = (t: ActivityType | undefined): t is RunActivityType => !!t && (RUN_TYPES as string[]).includes(t)

/** Rôle d'un tour écrit par la montre quand la séance a été programmée dans Garmin (échauffement, effort, récup, retour au calme). */
export type LapRole = 'echauffement' | 'effort' | 'recup' | 'retour'
/** `meters` peut être 0 (récup sur place) : `avgPaceSec` vaut alors 0. */
export interface ImportedLap { meters: number; seconds: number; avgPaceSec: number; avgHr?: number; role?: LapRole }
/** `km` = longueur du tronçon (1 pour un km entier, moins pour le dernier km partiel). */
export interface ImportedSplit { km: number; seconds: number; avgPaceSec: number; avgHr?: number }
/** `t` = secondes depuis le départ. */
export interface HrPoint { t: number; hr: number }

/** `google` : Google Health (Fitbit, Pixel Watch), mêmes données et mêmes analyses que `garmin`. */
export type ImportSource = 'garmin' | 'google' | 'fit' | 'manuel'
export type ImportStatus = 'a_rattacher' | 'rattachee' | 'ignoree'

export interface ImportedRun {
  /** Stable et déterministe : dérivé de `externalId` (même activité reçue deux fois = même enregistrement). */
  id: string
  clientId: string
  source: ImportSource
  /** Sert à l'idempotence. Garmin : `garmin:<id d'activité>`, quelle que soit la méthode de liaison. */
  externalId: string
  /** Date et heure locales, `YYYY-MM-DDTHH:MM:SS`. */
  startAt: string
  km: number
  /** Temps en mouvement s'il est disponible, sinon temps total. */
  seconds: number
  avgPaceSec: number
  avgHr?: number
  maxHr?: number
  elevationGain?: number
  laps?: ImportedLap[]
  splits?: ImportedSplit[]
  hrSeries?: HrPoint[]
  activityType: ActivityType
  matchedSessionId?: string
  status: ImportStatus
  /** Raison d'un statut « ignorée » (ex. hors programme). */
  note?: string
  /** Date d'origine de la séance déplacée par le rattachement (veille ou lendemain) : sert à annuler. */
  movedFromDate?: string
  /** « Fait comme prévu » : distance et temps du plan, pas une mesure (ne compte pas pour les records). */
  asPlanned?: boolean
}

/** Santé du jour : écrite par la synchro Garmin, un record par client et par jour. */
export interface HealthDay {
  id: string
  clientId: string
  date: string
  steps?: number
  sleepMinutes?: number
  sleepScore?: number
  sleepPhases?: { deepMin?: number; lightMin?: number; remMin?: number; awakeMin?: number }
  /** Dépense du jour selon la montre (kcal) : totale, et active (au-dessus du métabolisme de base). Garmin seulement ; mise à jour à chaque synchro. */
  kcalTotal?: number
  kcalActive?: number
  /** Activités enregistrées ce jour-là, tous sports (padel, vélo, muscu, course…) : calories cumulées (si Garmin les donne) et types. */
  sportKcal?: number
  sports?: ActivityType[]
}

/**
 * Statut de la liaison, sans aucun secret : écrit UNIQUEMENT par le serveur (le client ne peut pas se donner l'autorisation lui-même,
 * le serveur ne lit pas ce record pour décider), lu par le client et le coach.
 */
export interface GarminLink {
  id: string
  clientId: string
  /** Autorisation du coach (interrupteur de la fiche client). Le compte coach y a toujours droit. */
  allowed: boolean
  state: 'non_liee' | 'liee' | 'a_renouveler' | 'erreur'
  /** Méthode de liaison : `starter` = accès officiel Garmin (Garmin envoie les données) ; absent = ancienne liaison retirée (ignorée par l'app). */
  via?: 'starter'
  expiresAt?: string
  lastSyncAt?: string
  message?: string
  /** Sorties vues chez Garmin dont le fichier n'est pas encore prêt : l'app relance la synchro toute seule. */
  waiting?: number
  /** Garmin a refusé ou n'a pas répondu (429, panne) : pas de nouvel essai automatique avant ce moment (ms). Le bouton « Synchroniser » passe outre. */
  retryAt?: number
  /** Diagnostic sans donnée personnelle : ce que Garmin a répondu pour les calories (statut, noms des champs reçus). Sert à régler la lecture. */
  kcalProbe?: string
  /** L'utilisateur a autorisé l'import de séances (« Workout Import ») : MIND envoie les séances de course sur la montre. */
  workouts?: boolean
}

/** Réglage du client, modifiable par lui et par le coach : sa FC max (zones cardio). */
export interface GarminSettings {
  id: string
  clientId: string
  maxHr?: number
  /** Objectif de pas par jour, choisi par le client (absent = pas d'objectif). */
  stepGoal?: number
}

/** Ce que sait lire un fichier FIT ou une synchro, avant d'être rattaché à un client. */
export type RunData = Omit<ImportedRun, 'id' | 'clientId' | 'source' | 'externalId' | 'status' | 'matchedSessionId' | 'note'> & { externalId?: string }
