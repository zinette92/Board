/**
 * Modèles du board. Rien d'autre que des données : aucune logique, aucun import.
 *
 * Toutes les dates « instant » sont des ISO complètes (`createdAt`, `doneAt`),
 * toutes les dates « jour » sont des `YYYY-MM-DD` (`dueOn`, `startsOn`) — la
 * distinction évite les décalages de fuseau sur une échéance qui, pour un
 * humain, est un jour et pas un instant.
 */

export type ID = string

export type Board = {
  id: ID
  name: string
  emoji: string
  position: number
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type List = {
  id: ID
  boardId: ID
  name: string
  position: number
  /**
   * Hérité des débuts (listes « terminales ») — ignoré depuis le 18/08/2026 :
   * l'état terminé vit sur la carte (`doneAt`, coché à la main comme sur
   * Trello), et toutes les listes sont équivalentes. Conservé parce que des
   * lignes stockées le portent encore.
   */
  isDone: boolean
  /** Limite de travail en cours ; 0 = aucune limite. */
  wipLimit: number
  /** Teinte de fond de la colonne, dans la même palette que les étiquettes. */
  color: LabelColor | null
  /** Réduite en barre verticale, à la Trello. */
  collapsed: boolean
  /**
   * Liste de modèles : ses cartes servent de gabarits. Elles se comportent
   * comme toutes les autres, à ceci près qu'on peut les dupliquer et
   * programmer l'envoi d'une copie dans une autre liste.
   */
  isTemplate: boolean
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export const LABEL_COLORS = [
  'slate',
  'red',
  'amber',
  'green',
  'teal',
  'blue',
  'violet',
  'pink',
] as const
export type LabelColor = (typeof LABEL_COLORS)[number]

export type Label = {
  id: ID
  name: string
  /**
   * Couleur libre depuis le 18/08 (pipette type Figma) : un hex `#rrggbb` —
   * ou l'un des 8 noms historiques (`red`, `blue`…) sur les lignes anciennes,
   * que `resolveLabelColor` sait encore traduire.
   */
  color: string
  createdAt: string
}

export type ChecklistItem = {
  id: ID
  text: string
  done: boolean
  /** Échéance propre à l'étape, `YYYY-MM-DD` ou null. */
  dueOn: string | null
  /** Heure de l'échéance de l'étape, `HH:MM` ou null. */
  dueTime: string | null
  /**
   * La page du plan qui détaille cette étape, s'il y en a une.
   *
   * Le lien vit ICI et nulle part ailleurs : une page retrouve ses étapes en
   * les cherchant, plutôt qu'en tenant sa propre liste qui pourrait diverger.
   * Facultatif : les étapes écrites avant cette feature n'ont pas le champ.
   */
  pageId?: ID | null
  /**
   * La carte née de cette étape, s'il y en a une.
   *
   * Le lien sert dans les deux sens : l'étape sait qu'elle a déjà donné une
   * carte, et cocher cette carte coche l'étape. Facultatif, comme `pageId` :
   * les étapes d'avant ne l'ont pas.
   */
  cardId?: ID | null
}

/** Une carte peut porter plusieurs checklists, chacune avec son titre — comme sur Trello. */
export type Checklist = {
  id: ID
  title: string
  items: ChecklistItem[]
}

/**
 * Une page du plan de travail : comment on s'y prend, là où `description` dit
 * ce qu'est la tâche. Plusieurs pages par carte, chacune avec son titre — un
 * gros chantier se découpe (demande user).
 */
export type WorkPage = {
  id: ID
  title: string
  /** Markdown, comme la description. */
  content: string
  /** ISO : affiché sous l'éditeur, « dernière modification le… ». */
  updatedAt: string
}

/**
 * Les trois niveaux de priorité d'une carte. Indépendants de l'étiquette : une
 * tâche de santé peut être prioritaire, une tâche business secondaire.
 */
export const CARD_PRIORITIES = ['high', 'normal', 'low'] as const
export type CardPriority = (typeof CARD_PRIORITIES)[number]

export type Card = {
  id: ID
  boardId: ID
  listId: ID
  title: string
  /** Markdown. */
  description: string
/**
   * Texte du plan d'avant les pages. Conservé tel quel, plus lu par
   * l'interface : [[WorkPage]] a pris le relais.
   */
  workPlan: string
  /**
   * Le plan de travail, en pages. Vide tant qu'on n'a rien écrit ; la
   * première naît à l'ouverture du plan.
   */
  workPages: WorkPage[]
  position: number
  /** Objectif SMART servi par cette tâche, s'il y en a un. */
  goalId: ID | null
  /**
   * Ce que la carte apporte à la mesure de l'objectif quand elle est terminée,
   * dans l'unité de l'objectif. 1 par défaut : « une tâche = une unité ».
   */
  contribution: number
  labelIds: ID[]
  /**
   * Haute, normale ou basse. C'est elle qui groupe la journée, et non la
   * position de la carte dans sa colonne.
   */
  priority: CardPriority
  /** `YYYY-MM-DD` ou null. */
  dueOn: string | null
  /** Heure de l'échéance, `HH:MM` ou null — n'existe qu'avec `dueOn`. */
  dueTime: string | null
  /** Coché à la main (rond de la carte), jamais déduit de la liste. */
  doneAt: string | null
  /**
   * Mise en attente **manuelle** : la tâche est bloquée ou repoussée, et c'est
   * le user qui la marque. Sans aucun rapport avec `schedule`, qui est une date.
   */
  waiting: boolean
  /**
   * Pourquoi elle attend — texte libre, affiché sur la carte du tableau.
   * Vide dès que `waiting` retombe : la raison ne survit pas à l'attente.
   */
  waitingReason: string
  /**
   * Jour où se relancer, `YYYY-MM-DD` ou null. Une carte en attente sans
   * relance dort indéfiniment ; avec une date, elle se signale le jour venu.
   * Vidée en même temps que la raison quand l'attente est retirée.
   */
  waitingUntil: string | null
  /** Heure de la relance, `HH:MM` ou null — n'existe qu'avec `waitingUntil`. */
  waitingTime: string | null
  checklists: Checklist[]
  /**
   * Rappel dont cette carte est née (le « + » de l'onglet Rappels), ou null.
   * Cocher la carte valide l'échéance, et valider l'échéance coche la carte :
   * la même chose ne se pointe pas deux fois.
   */
  reminderId: ID | null
  /**
   * L'échéance acquittée, `YYYY-MM-DD`. Un rappel qui se répète en a
   * plusieurs — son identité seule ne dirait pas laquelle.
   */
  reminderOn: string | null
  /** Nombre de pièces jointes ; les fichiers eux-mêmes vivent dans leur propre store. */
  attachmentCount: number
  /** Envoi programmé — n'a de sens que pour une carte d'une liste de modèles. */
  schedule: CardSchedule | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

/**
 * Les octets vivent dans le bucket Storage `attachments` ; ce type n'en porte
 * que les métadonnées, plus une URL signée temporaire pour l'affichage.
 */
export type Attachment = {
  id: ID
  cardId: ID
  name: string
  mime: string
  size: number
  /** Chemin dans le bucket : `{user_id}/{id}`. */
  path: string
  /** URL signée, valable quelques heures. */
  url: string
  createdAt: string
}

export const GOAL_CATEGORIES = ['health', 'business', 'personal'] as const
export type GoalCategory = (typeof GOAL_CATEGORIES)[number]

export const GOAL_CATEGORY_LABELS: Record<GoalCategory, string> = {
  health: 'Santé',
  business: 'Business',
  personal: 'Personnel',
}

/** Horizon d'un objectif — 3 objectifs max par domaine et par période. */
export const GOAL_PERIODS = ['weekly', 'monthly', 'quarter', 'yearly'] as const
export type GoalPeriod = (typeof GOAL_PERIODS)[number]

export const GOAL_PERIOD_LABELS: Record<GoalPeriod, string> = {
  weekly: 'Hebdo',
  monthly: 'Mensuel',
  quarter: 'Trimestre',
  yearly: 'Annuel',
}

export type GoalStatus = 'active' | 'paused' | 'archived'

/**
 * Palier : un jalon chiffré et daté sur la route de l'objectif — « au 1er
 * octobre, être à 900 ». C'est la trajectoire attendue, et c'est elle qui sert
 * à dire si l'on est en avance ou en retard (plutôt que le temps écoulé).
 */
/**
 * Forme d'un objectif, choisie à la création.
 * - `simple` : atteint ou non, rien d'autre.
 * - `steps` : une liste d'étapes à cocher ; l'avancement en découle.
 * - `smart` : le formulaire complet (mesure, moyens, pertinence, paliers).
 */
export const GOAL_KINDS = ['simple', 'steps', 'smart'] as const
export type GoalKind = (typeof GOAL_KINDS)[number]

export const GOAL_KIND_LABELS: Record<GoalKind, string> = {
  simple: 'Simple',
  steps: 'Multi-étapes',
  smart: 'SMART',
}

export const GOAL_KIND_HINTS: Record<GoalKind, string> = {
  simple: "Un objectif tout ou rien : atteint, ou pas encore.",
  steps: 'Une liste d’étapes à cocher — l’avancement suit les étapes faites.',
  smart: 'Le formulaire complet : mesure chiffrée, moyens, pertinence, paliers.',
}

/** Étape d'un objectif « multi-étapes ». */
export type GoalStep = {
  id: ID
  text: string
  done: boolean
  /** Échéance propre à l'étape, `YYYY-MM-DD` — facultative. */
  dueOn: string | null
  /**
   * Objectif d'une période plus courte issu de cette étape, s'il existe.
   * Le lien est vivant : atteindre cet objectif coche l'étape ici.
   */
  goalId: ID | null
}

export type GoalMilestone = {
  id: ID
  /** Libellé libre, facultatif : la date et la cible se suffisent souvent. */
  label: string
  /** Valeur à atteindre à cette date, dans l'unité de l'objectif. */
  target: number
  /** `YYYY-MM-DD`. */
  dueOn: string
}

/**
 * Objectif SMART. Les cinq critères sont des champs distincts et non un texte
 * libre : c'est ce qui permet de dire à l'écran ce qui manque à un objectif
 * pour être réellement SMART, au lieu de faire confiance à la bonne volonté.
 */
export type Goal = {
  id: ID
  /** S — Spécifique. */
  title: string
  specific: string
  /** M — Mesurable. */
  metric: string
  target: number
  unit: string
  /** Ce qui est déjà acquis hors de l'outil, pour ne pas repartir de zéro. */
  manualProgress: number
  /** A — Atteignable : les moyens concrets qu'on se donne. */
  achievable: string
  /** R — Pertinent : pourquoi cet objectif compte. */
  relevant: string
  /** T — Temporel. `YYYY-MM-DD`. */
  startsOn: string
  dueOn: string
  /** Paliers intermédiaires, triés par date. */
  milestones: GoalMilestone[]
  category: GoalCategory
  period: GoalPeriod
  kind: GoalKind
  /** Étapes du type « multi-étapes » ; vide pour les autres formes. */
  steps: GoalStep[]
  /** Objectif dont cet objectif est issu (étape promue), s'il y en a un. */
  sourceGoalId: ID | null
  sourceStepId: ID | null
  status: GoalStatus
  position: number
  createdAt: string
  updatedAt: string
}

export const RECURRENCE_UNITS = ['day', 'week', 'month', 'year'] as const
export type RecurrenceUnit = (typeof RECURRENCE_UNITS)[number]

/**
 * Rythme d'un rappel. Deux formes seulement :
 * - `interval` couvre « tous les jours », « toutes les 2 semaines », « tous les
 *   3 mois », « chaque année » ;
 * - `weekdays` couvre « les lundi et jeudi ».
 * `null` (hors de ce type) signifie « une seule fois ».
 */
export type Repeat =
  | { kind: 'interval'; interval: number; unit: RecurrenceUnit }
  | { kind: 'weekdays'; days: number[] }

/**
 * Jour du mois d'une automatisation mensuelle : un quantième, le dernier jour
 * du mois, ou son dernier jour ouvré.
 */
export type MonthDay = number | 'last' | 'last-business'

/**
 * Rythme d'une automatisation : les deux formes des rappels, plus le mensuel
 * par quantième qu'eux n'ont pas. « Tous les mois » en intervalle dérive dès
 * qu'un mois est trop court (31 janvier → 28 février → 28 mars…), là où « le
 * dernier jour » doit rester le dernier jour.
 */
export type ScheduleRepeat = Repeat | { kind: 'monthday'; day: MonthDay }

/**
 * Automatisation portée par une carte modèle : le jour venu, une **copie**
 * part dans la liste voulue, l'original restant dans la liste de modèles.
 *
 * La destination est mémorisée par **nom** et non par identifiant : c'est ce
 * qui permet de recréer la liste si elle a disparu, plutôt que de perdre
 * l'envoi.
 */
export type CardSchedule = {
  /** Nom de la liste de destination ; recréée à l'identique si absente. */
  listName: string
  /** Prochaine date d'envoi, `YYYY-MM-DD`. */
  nextOn: string
  /** `null` = un seul envoi. */
  repeat: ScheduleRepeat | null
  active: boolean
  /** Dernier envoi effectué, pour l'afficher sans deviner. */
  lastRunOn: string | null
}

/**
 * Rappel : une échéance datée et heurée, qui n'apparaît que dans le
 * **calendrier** — jamais sur le tableau, et sans créer de carte.
 */
export type Reminder = {
  id: ID
  title: string
  /** Précision libre : contexte, lien, numéro de dossier… */
  note: string
  /** Domaine de rattachement — les trois mêmes que les objectifs. */
  domain: GoalCategory
  labelIds: ID[]
  /** Première occurrence (ou la seule), `YYYY-MM-DD`. */
  startsOn: string
  /** Heure du rappel, `HH:MM`. */
  at: string
  /** `null` = rappel unique. */
  repeat: Repeat | null
  /** Pré-avis : prévenir aussi X jours avant l'échéance. 0 = pas de pré-avis. */
  leadDays: number
  active: boolean
  /**
   * Occurrences validées, `YYYY-MM-DD`. Une liste et **pas** un repère de
   * progression : chaque échéance se valide séparément, donc oublier lundi ne
   * le fait pas disparaître quand mardi arrive. Élaguée au-delà d'un an.
   */
  doneOn: string[]
  /**
   * Occurrences retirées de la série, `YYYY-MM-DD` : reportées ailleurs, ou
   * simplement passées à la trappe. Ce n'est PAS une validation — rien n'a
   * été fait ce jour-là, l'échéance a seulement déménagé.
   */
  skipOn: string[]
  /**
   * Occurrences ajoutées à la série, `YYYY-MM-DD` : les dates d'arrivée des
   * reports. Un rappel annuel reporté au mois prochain garde son rythme
   * annuel ET réapparaît le mois prochain.
   */
  extraOn: string[]
  /** Dernier jour où une notification a été émise, pour ne pas la répéter. */
  notifiedOn: string | null
  createdAt: string
  updatedAt: string
}

/** Tout ce que l'app tient en mémoire. Le jeu de données d'un usage perso y rentre sans peine. */
/**
 * Une catégorie de notes. Volontairement distincte des étiquettes de cartes :
 * on ne range pas ses idées comme on range son travail, et mêler les deux
 * imposerait de créer une étiquette de tableau pour chaque sujet de carnet.
 */
export type NoteCategory = {
  id: ID
  name: string
  /** Hex `#rrggbb`, comme une étiquette. */
  color: string
  position: number
  createdAt: string
}

/** Une note : un titre, du markdown, une catégorie — et l'archivage pour la ranger. */
export type Note = {
  id: ID
  /** Null quand la note n'est rangée nulle part, ou que sa catégorie a disparu. */
  categoryId: ID | null
  title: string
  /** Markdown, comme la description d'une carte. */
  body: string
  position: number
  /** Archivée : rangée sans être perdue. ISO, ou null. */
  archivedAt: string | null
  createdAt: string
  updatedAt: string
}

/** Une étape de routine : ce qu'on fait, et combien de temps ça prend. */
export type RoutineStep = {
  id: ID
  title: string
  /** Durée en minutes. */
  minutes: number
}

/**
 * Le rythme d'une routine. Quatre formes, parce que « tous les jours », « le
 * lundi et le jeudi » et « trois fois par semaine » ne se disent pas pareil
 * et ne se tiennent pas pareil.
 */
export type RoutineFrequency =
  | { kind: 'daily' }
  /** Des jours précis, 1 = lundi … 7 = dimanche. */
  | { kind: 'weekdays'; days: number[] }
  | { kind: 'perWeek'; count: number }
  | { kind: 'perMonth'; count: number }

/**
 * Une routine : un titre, une étiquette, des étapes minutées, un rythme.
 *
 * Le temps total ne figure pas ici : il se somme depuis les étapes
 * ([[lib/routines.ts]]), pour qu'aucun total périmé ne traîne en base.
 */
export type Routine = {
  id: ID
  title: string
  /** L'étiquette, comme une carte — null si la routine n'en porte pas. */
  labelId: ID | null
  steps: RoutineStep[]
  frequency: RoutineFrequency
  position: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
}

/** Les deux rayons du panneau de régularité. */
export type HabitScope = 'daily' | 'long'

/**
 * Un objectif de régularité : tenir une chose un certain nombre de jours.
 *
 * Rien n'est stocké du compteur — ni le nombre de jours tenus, ni la dernière
 * coche. Seuls le jour de départ et les journées ratées sont en base ; le
 * reste se recalcule ([[lib/habits.ts]]), et reste donc juste même si l'outil
 * n'a pas été ouvert depuis un mois.
 */
export type Habit = {
  id: ID
  title: string
  /** 'daily' : les trois objectifs du jour. 'long' : la longue traîne. */
  scope: HabitScope
  /** Le nombre de jours visé, choisi à la création. */
  targetDays: number
  /** Premier jour compté, `YYYY-MM-DD`. */
  startedOn: string
  /** Les journées marquées « pas respectée », `YYYY-MM-DD`. */
  missedDays: string[]
  position: number
  /** Rangé — cible atteinte ou objectif abandonné — mais toujours consultable. */
  archivedAt: string | null
  createdAt: string
  updatedAt: string
}

export type Snapshot = {
  boards: Board[]
  lists: List[]
  cards: Card[]
  labels: Label[]
  goals: Goal[]
  reminders: Reminder[]
  noteCategories: NoteCategory[]
  notes: Note[]
  habits: Habit[]
  routines: Routine[]
}
