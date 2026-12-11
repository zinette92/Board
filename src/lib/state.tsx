/**
 * État de l'application et **toutes** les mutations.
 *
 * Répartition volontaire : `repo.ts` ne sait que lire et écrire, ce fichier
 * détient les règles métier (ce que veut dire « terminée », ce qui se passe en
 * cascade quand on supprime une liste…). C'est ce qui a permis de passer
 * d'IndexedDB à Supabase sans toucher une ligne ici.
 *
 * Chaque action écrit d'abord, met l'état à jour ensuite : on ne peut donc
 * jamais afficher un état qui n'a pas été enregistré. Le prix est un aller-retour
 * réseau par mutation — acceptable pour un usage personnel, et bien plus sûr
 * qu'un affichage optimiste qui divergerait en cas d'échec.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import {
  makeBoard,
  makeCard,
  makeChecklist,
  makeChecklistItem,
  makeGoal,
  makeHabit,
  makeLabel,
  makeRoutine,
  makeList,
} from './create'
import { addDays, dueMoment, today } from './dates'
import {
  LIST_DONE,
  LIST_REMINDER,
  LIST_TODAY,
  LIST_WAITING,
  isDoneList,
  isReminderList,
  isRoutedList,
  isThisWeekList,
  isTodayList,
  isTomorrowList,
  listForDue,
  movesToToday,
} from './lists'
import { useToday } from './useToday'
import { isValidated } from './reminders'
import { afterRun, isDue } from './models'
import { newId, nowIso } from './id'
import { goalProgress } from './goals'
import { periodWindow } from './periods'
import { prepareWallpaper } from './image'
import {
  byPosition,
  needsRenumber,
  positionAtEnd,
  positionAtStart,
  positionBetween,
  positionForIndex,
  renumber,
} from './ordering'
import * as repo from './repo'
import { markSeeded, seedIfEmpty } from './seed'
import type {
  Attachment,
  Note,
  NoteCategory,
  Board,
  Card,
  CardSchedule,
  Checklist,
  ChecklistItem,
  Goal,
  GoalCategory,
  GoalKind,
  GoalPeriod,
  Habit,
  HabitScope,
  ID,
  Routine,
  Label,
  List,
  Reminder,
  Snapshot,
} from './types'

/** Au-delà, on refuse : ce sera aussi la limite raisonnable côté Supabase Storage. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

const EMPTY: Snapshot = {
  noteCategories: [],
  notes: [],
  habits: [],
  routines: [],
  boards: [],
  lists: [],
  cards: [],
  labels: [],
  goals: [],
  reminders: [],
}

type Row = { id: ID }

/** Remplace les lignes modifiées dans une collection, en conservant les autres. */
function upsert<T extends Row>(current: T[], changed: T[]): T[] {
  if (changed.length === 0) return current
  const byId = new Map(changed.map((row) => [row.id, row]))
  const merged = current.map((row) => byId.get(row.id) ?? row)
  const known = new Set(current.map((row) => row.id))
  return [...merged, ...changed.filter((row) => !known.has(row.id))]
}

function without<T extends Row>(current: T[], ids: ID[]): T[] {
  const drop = new Set(ids)
  return current.filter((row) => !drop.has(row.id))
}

/**
 * La remontée des échéances arrive le 9 décembre 2026 : ce qui était déjà
 * échu avant reste où il est. Sans ce seuil, le premier chargement aurait
 * bousculé d'un coup toutes les listes avec les retards accumulés.
 */
const LIFTS_SINCE = dueMoment('2026-12-09', null)

/**
 * L'instant où l'échéance de la carte est arrivée, s'il est passé — null
 * sinon, et pour une carte terminée : elle n'a plus rien à rappeler.
 */
function expiredAt(card: Card, now: Date): Date | null {
  if (card.dueOn === null || card.doneAt !== null) return null
  const moment = dueMoment(card.dueOn, card.dueTime)
  return moment <= now && moment >= LIFTS_SINCE ? moment : null
}

export type Store = {
  ready: boolean
  error: string | null
  dismissError: () => void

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

  updateBoard: (id: ID, patch: Partial<Board>) => Promise<void>
  deleteBoard: (id: ID) => Promise<void>

  createList: (boardId: ID, name: string) => Promise<List | undefined>
  updateList: (id: ID, patch: Partial<List>) => Promise<void>
  deleteList: (id: ID) => Promise<void>
  moveList: (id: ID, targetIndex: number) => Promise<void>

  /** L'étiquette est choisie à la création : une carte en porte une, et une seule. */
  createCard: (boardId: ID, listId: ID, title: string, labelId?: ID) => Promise<Card | undefined>
  updateCard: (id: ID, patch: Partial<Card>) => Promise<void>
  moveCard: (id: ID, toListId: ID, targetIndex: number) => Promise<void>
  moveCardBetween: (id: ID, toListId: ID, beforeId: ID | null, afterId: ID | null) => Promise<void>
  /**
   * Envoie une carte dans la liste de ce nom, sur le tableau de la carte —
   * créée au besoin, comme toute destination désignée par nom. `at` dit où
   * elle se pose : en tête ou en queue.
   */
  sendCardTo: (id: ID, listName: string, at: 'start' | 'end') => Promise<void>
  /**
   * Coche ou décoche le rond « terminée ». Cocher renvoie la carte en tête de
   * DONE ; décocher la laisse où elle est.
   */
  setCardDone: (id: ID, done: boolean) => Promise<void>
  archiveCard: (id: ID) => Promise<void>
  deleteCard: (id: ID) => Promise<void>
  /**
   * Copie une carte juste sous l'originale, pièces jointes exclues. La copie
   * d'un **modèle** fait exception : elle part en haut de TODAY — sauf si une
   * liste est nommée, auquel cas c'est elle qui l'emporte.
   */
  duplicateCard: (id: ID, toListId?: ID) => Promise<Card | undefined>
  /**
   * Fait naître une carte à partir d'un morceau d'une autre — une checklist,
   * une étape. Elle hérite de l'étiquette de sa carte d'origine et se pose en
   * tête de TODAY : c'est une tâche à faire, pas une archive.
   */
  createCardFromPart: (
    cardId: ID,
    title: string,
    /** L'étape d'origine : la carte et elle se répondront ensuite. */
    origin?: { checklistId: ID; itemId: ID },
  ) => Promise<Card | undefined>
  /**
   * Met une étape de checklist en attente. La colonne d'attente ne porte que
   * des cartes : c'est donc la carte de l'étape qui y part, en tête — celle
   * qui en est déjà née s'il y en a une, sinon une nouvelle, liée à l'étape
   * comme par « Faire une carte de cette étape ». Cocher la carte cochera
   * l'étape. Raison et relance sont posées d'emblée (demande user).
   */
  holdChecklistItem: (
    cardId: ID,
    checklistId: ID,
    itemId: ID,
    hold: { reason: string; until: string | null; time: string | null },
  ) => Promise<void>
  /**
   * Met la carte en attente, ou l'en retire. La mise en attente l'envoie en
   * haut de WAITING et retient la raison ; la sortie d'attente efface celle-ci
   * et laisse la carte où elle est.
   */
  setCardWaiting: (id: ID, waiting: boolean, reason?: string) => Promise<void>
  /**
   * Fait de cet objectif une tâche du tableau : la carte naît rattachée à
   * l'objectif et porte ce qu'il manque pour atteindre la cible — la cocher
   * termine donc l'objectif.
   */
  createCardForGoal: (goalId: ID, listId: ID) => Promise<Card | undefined>
  /** Programme (ou déprogramme, avec `null`) l'envoi d'une carte modèle. */
  setCardSchedule: (id: ID, schedule: CardSchedule | null) => Promise<void>
  /** Envoie tout de suite une copie, sans attendre la date. */
  sendModelNow: (id: ID) => Promise<void>
  /** Produit les envois échus ; renvoie le nombre de copies créées. */
  runDueSchedules: () => Promise<number | undefined>
  /** Fait passer dans TODAY ce qui attendait dans TOMORROW ; renvoie le nombre de cartes. */
  drainTomorrow: () => Promise<number | undefined>
  /**
   * Remonte en tête de leur liste les cartes dont l'échéance vient d'arriver ;
   * renvoie le nombre de cartes remontées.
   */
  liftDueCards: () => Promise<number | undefined>
  /**
   * Range les cartes datées de la réserve dans la liste que leur date
   * commande ; renvoie le nombre de cartes déplacées.
   */
  routeByDue: () => Promise<number | undefined>

  addChecklist: (cardId: ID, title?: string) => Promise<Checklist | undefined>
  renameChecklist: (cardId: ID, checklistId: ID, title: string) => Promise<void>
  removeChecklist: (cardId: ID, checklistId: ID) => Promise<void>
  addChecklistItem: (cardId: ID, checklistId: ID, text: string) => Promise<void>
  /** Plusieurs étapes d'un coup — un collé multiligne — en une seule écriture. */
  addChecklistItems: (cardId: ID, checklistId: ID, texts: string[]) => Promise<void>
  updateChecklistItem: (
    cardId: ID,
    checklistId: ID,
    itemId: ID,
    patch: Partial<ChecklistItem>,
  ) => Promise<void>
  removeChecklistItem: (cardId: ID, checklistId: ID, itemId: ID) => Promise<void>

  /* ------------------------------------------------------------------ Notes */
  /** Une catégorie de carnet, créée par le user — rien à voir avec les étiquettes. */
  createNoteCategory: (name: string, color: string) => Promise<NoteCategory | undefined>
  updateNoteCategory: (id: ID, patch: Partial<NoteCategory>) => Promise<void>
  /** Supprime la catégorie ; ses notes restent, rangées nulle part. */
  deleteNoteCategory: (id: ID) => Promise<void>
  /** Une note vide, en tête de sa catégorie : le titre et le corps viennent après. */
  /** Une routine neuve, vide : ses étapes se posent ensuite. */
  createRoutine: (title: string) => Promise<Routine | undefined>
  updateRoutine: (id: ID, patch: Partial<Routine>) => Promise<void>
  deleteRoutine: (id: ID) => Promise<void>

  /**
   * Un objectif de régularité. La série démarre aujourd'hui ; `scope` dit
   * dans quel onglet du panneau il se range.
   */
  createHabit: (
    title: string,
    scope: HabitScope,
    targetDays: number,
  ) => Promise<Habit | undefined>
  updateHabit: (id: ID, patch: Partial<Habit>) => Promise<void>
  /**
   * Bascule une journée entre « tenue » et « ratée ». C'est la seule main
   * portée sur la série : le reste se recalcule ([[lib/habits.ts]]).
   */
  toggleHabitDay: (id: ID, day: string) => Promise<void>
  setHabitArchived: (id: ID, archived: boolean) => Promise<void>
  /** Repart de zéro aujourd'hui, sans toucher à la cible ni au titre. */
  restartHabit: (id: ID) => Promise<void>
  deleteHabit: (id: ID) => Promise<void>

  createNote: (categoryId: ID | null) => Promise<Note | undefined>
  updateNote: (id: ID, patch: Partial<Note>) => Promise<void>
  /** Archive ou désarchive : la note est rangée, jamais perdue. */
  setNoteArchived: (id: ID, archived: boolean) => Promise<void>
  deleteNote: (id: ID) => Promise<void>

  createLabel: (name: string, color: string) => Promise<void>
  updateLabel: (id: ID, patch: Partial<Label>) => Promise<void>
  deleteLabel: (id: ID) => Promise<void>
  toggleCardLabel: (cardId: ID, labelId: ID) => Promise<void>

  createGoal: (
    category: GoalCategory,
    period?: GoalPeriod,
    window?: { from: string; to: string },
    kind?: GoalKind,
  ) => Promise<Goal | undefined>
  updateGoal: (id: ID, patch: Partial<Goal>) => Promise<void>
  deleteGoal: (id: ID) => Promise<void>
  /**
   * Transforme une étape en objectif d'une période plus courte, lié à elle.
   * Renvoie l'objectif créé.
   */
  promoteStep: (goalId: ID, stepId: ID, period: GoalPeriod) => Promise<Goal | undefined>

  /**
   * Fait exister un rappel à partir du BROUILLON de la fiche de création. Tant
   * que cette action n'a pas été appelée, le rappel n'est nulle part : ni en
   * base, ni dans les notifications, ni dans « À valider ».
   */
  createReminder: (draft: Reminder) => Promise<Reminder | undefined>
  /**
   * Valide (ou dévalide) UNE occurrence datée d'un rappel.
   *
   * Si une carte est née de cette échéance (`createCardFromReminder`), elle
   * suit : validée, elle se coche et part dans DONE.
   */
  setReminderDone: (id: ID, on: string, done: boolean) => Promise<void>
  /**
   * Transforme une échéance de rappel en carte, en tête de TODAY.
   *
   * Un rappel dit « c'est aujourd'hui », il ne dit pas « voilà le travail » :
   * tant que l'échéance reste dans son bandeau, elle n'est pas dans le flux de
   * la journée. La carte emporte le titre, la note, les étiquettes et la date
   * de l'échéance — et la retient, pour que cocher l'une valide l'autre.
   *
   * Rend la carte existante si elle a déjà été créée : une échéance ne donne
   * jamais deux cartes.
   */
  createCardFromReminder: (boardId: ID, reminderId: ID, on: string) => Promise<Card | undefined>
  updateReminder: (id: ID, patch: Partial<Reminder>) => Promise<void>
  deleteReminder: (id: ID) => Promise<void>

  readAttachments: (cardId: ID) => Promise<Attachment[] | undefined>
  addAttachment: (cardId: ID, file: File) => Promise<void>
  removeAttachment: (cardId: ID, attachmentId: ID) => Promise<void>

  /**
   * URL d'objet du fond d'écran par tableau. Clé absente = pas encore chargé
   * (appeler `loadWallpaper`), null = ce tableau n'a pas de fond.
   */
  wallpapers: Record<ID, string | null>
  loadWallpaper: (boardId: ID) => Promise<void>
  setWallpaper: (boardId: ID, file: File) => Promise<void>
  clearWallpaper: (boardId: ID) => Promise<void>

  resetAll: () => Promise<void>
}

const StoreContext = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /**
   * Miroir synchrone de l'état : les actions asynchrones lisent ici plutôt que
   * dans la valeur capturée par la clôture, qui peut être périmée après un
   * `await`.
   */
  const snapRef = useRef<Snapshot>(EMPTY)

  const [wallpapers, setWallpapers] = useState<Record<ID, string | null>>({})
  /** Chargements en cours : StrictMode et les re-rendus ne doivent pas relire le Blob. */
  const wallpaperLoads = useRef(new Set<ID>())
  /** Accès aux actions depuis les effets, sans les mettre en dépendance. */
  const actionsRef = useRef<{
    runDueSchedules: () => Promise<number | undefined>
    drainTomorrow: () => Promise<number | undefined>
    liftDueCards: () => Promise<number | undefined>
    routeByDue: () => Promise<number | undefined>
  } | null>(null)

  const apply = useCallback((patch: Partial<Snapshot>) => {
    snapRef.current = { ...snapRef.current, ...patch }
    setSnapshot(snapRef.current)
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        await seedIfEmpty()
        const loaded = await repo.loadSnapshot()
        if (cancelled) return
        snapRef.current = loaded
        setSnapshot(loaded)
      } catch (cause) {
        if (!cancelled) setError(describe(cause))
      } finally {
        if (!cancelled) setReady(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  /** Les balayages déplacent des cartes : ils passent en file, jamais de front. */
  const sweeps = useRef<Promise<unknown>>(Promise.resolve())
  const queueSweep = useCallback((work: () => Promise<unknown>) => {
    const next = sweeps.current
      .then(work)
      .catch((cause) => console.error('Balayage interrompu', cause))
    sweeps.current = next
    return next
  }, [])

  /**
   * Le rendez-vous du jour : les envois de modèles échus, le passage de
   * TOMORROW dans TODAY, puis les échéances arrivées. À l'ouverture — une
   * application web ne tourne pas en tâche de fond — PUIS à chaque
   * changement de jour. Sans ce second
   * rendez-vous, une application installée laissée ouverte (le cas normal
   * ici) ne balaie plus jamais : l'envoi du 1er du mois n'arrivait pas tant
   * que l'onglet n'avait pas été rechargé.
   *
   * L'un après l'autre, jamais de front : tous déplacent des cartes et
   * calculent leurs positions à partir du même état.
   */
  const day = useToday()
  const sweptOn = useRef<string | null>(null)
  useEffect(() => {
    if (!ready || sweptOn.current === day) return
    sweptOn.current = day
    void queueSweep(async () => {
      await actionsRef.current?.runDueSchedules()
      await actionsRef.current?.drainTomorrow()
      await actionsRef.current?.routeByDue()
      await actionsRef.current?.liftDueCards()
    })
  }, [ready, day, queueSweep])

  /**
   * Une échéance a souvent une heure : le rendez-vous du jour ne suffit pas à
   * la voir arriver. Chaque minute, on regarde — un parcours en mémoire, qui
   * n'écrit que ce qui remonte. Un passage encore en cours (réseau lent) n'en
   * empile pas un second.
   */
  const liftPending = useRef(false)
  useEffect(() => {
    if (!ready) return
    const timer = setInterval(() => {
      if (liftPending.current) return
      liftPending.current = true
      void queueSweep(async () => {
        try {
          await actionsRef.current?.liftDueCards()
        } finally {
          liftPending.current = false
        }
      })
    }, 60_000)
    return () => clearInterval(timer)
  }, [ready, queueSweep])

  /** Toute action passe par ici : une écriture qui échoue ne modifie pas l'affichage. */
  const guard = useCallback(async <T,>(body: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await body()
    } catch (cause) {
      setError(describe(cause))
      return undefined
    }
  }, [])

  const actions = useMemo<
    Omit<Store, keyof Snapshot | 'ready' | 'error' | 'dismissError' | 'wallpapers'>
  >(() => {
    const snap = () => snapRef.current

    const cardsOfList = (listId: ID, exclude?: ID) =>
      snap()
        .cards.filter(
          (card) => card.listId === listId && card.archivedAt === null && card.id !== exclude,
        )
        .sort(byPosition)

    const listsOfBoard = (boardId: ID, exclude?: ID) =>
      snap()
        .lists.filter(
          (list) => list.boardId === boardId && list.archivedAt === null && list.id !== exclude,
        )
        .sort(byPosition)

    const saveCards = async (changed: Card[]) => {
      await repo.cards.putMany(changed)
      apply({ cards: upsert(snap().cards, changed) })
    }

    const saveLists = async (changed: List[]) => {
      await repo.lists.putMany(changed)
      apply({ lists: upsert(snap().lists, changed) })
    }

    /**
     * Dépose une copie de la carte modèle dans la liste voulue.
     *
     * La destination est retrouvée par NOM, sans tenir compte de la casse ;
     * si elle n'existe plus (ou n'a jamais existé), elle est créée sur-le-champ
     * plutôt que de perdre l'envoi — comportement demandé explicitement.
     */
    const sendCopy = async (model: Card, schedule: CardSchedule) => {
      const target = await listNamed(model.boardId, schedule.listName.trim() || 'Reçues')

      const copy = makeCard(
        model.boardId,
        target.id,
        model.title,
        positionAtEnd(cardsOfList(target.id).map((item) => item.position)),
      )
      const next: Card = {
        ...copy,
        description: model.description,
        workPlan: model.workPlan,
        goalId: model.goalId,
        contribution: model.contribution,
        labelIds: [...model.labelIds],
        // Jamais d'échéance sur la copie : une carte produite par une
        // automatisation n'a rien à faire dans le calendrier (demande user).
        dueOn: null,
        checklists: model.checklists.map((checklist) => ({
          ...checklist,
          id: newId(),
          items: checklist.items.map((item) => ({ ...item, id: newId(), done: false })),
        })),
      }
      await repo.cards.put(next)
      apply({ cards: upsert(snap().cards, [next]) })
    }

    /** Toutes les mutations de checklists passent par là : relire, transformer, écrire. */
    const patchChecklists = async (cardId: ID, map: (lists: Checklist[]) => Checklist[]) => {
      const card = snap().cards.find((item) => item.id === cardId)
      if (!card) return
      const next = { ...card, checklists: map(card.checklists), updatedAt: nowIso() }
      await repo.cards.put(next)
      apply({ cards: upsert(snap().cards, [next]) })
    }

    /**
     * Place une carte à une position donnée, en renumérotant si les flottants
     * s'épuisent. Déplacer une carte ne touche JAMAIS à son état terminé :
     * comme sur Trello, « terminée » vit sur la carte (`doneAt`), et les listes
     * sont toutes équivalentes.
     */
    const placeCard = async (card: Card, toListId: ID, position: number) => {
      const toList = snap().lists.find((list) => list.id === toListId)
      if (!toList) return
      const moved: Card = {
        ...card,
        listId: toListId,
        boardId: toList.boardId,
        position,
        updatedAt: nowIso(),
      }
      const resulting = [...cardsOfList(toListId, card.id), moved].sort(byPosition)
      await saveCards(
        needsRenumber(resulting.map((item) => item.position)) ? renumber(resulting) : [moved],
      )
    }

    /**
     * Un objectif issu d'une étape reste collé à elle : dès qu'il est atteint,
     * l'étape d'origine se coche — et se décoche s'il retombe sous la cible.
     * Point de passage unique : toutes les écritures d'objectif passent par
     * `updateGoal`.
     */
    const syncParentStep = async (goal: Goal) => {
      if (!goal.sourceGoalId || !goal.sourceStepId) return
      const parent = snap().goals.find((item) => item.id === goal.sourceGoalId)
      const step = parent?.steps.find((item) => item.id === goal.sourceStepId)
      if (!parent || !step) return
      const done = goalProgress(goal, snap().cards).ratio >= 1
      if (step.done === done) return
      const next: Goal = {
        ...parent,
        steps: parent.steps.map((item) =>
          item.id === goal.sourceStepId ? { ...item, done } : item,
        ),
        updatedAt: nowIso(),
      }
      await repo.goals.put(next)
      apply({ goals: upsert(snap().goals, [next]) })
    }

    /**
     * Une carte rattachée vient de changer : l'objectif qu'elle nourrit a pu
     * franchir sa cible — ou repasser dessous. `syncParentStep` ne fait
     * quelque chose que si cet objectif est lui-même issu d'une étape ; c'est
     * ce qui manquait pour que cocher une carte coche l'étape d'origine.
     */
    const syncGoalOfCard = async (goalId: ID | null) => {
      if (!goalId) return
      const goal = snap().goals.find((item) => item.id === goalId)
      if (goal) await syncParentStep(goal)
    }

    /**
     * La liste de ce nom sur ce tableau, créée si elle n'existe pas encore.
     * Toutes les destinations automatiques passent par là — automatisations,
     * TODAY d'une copie de modèle, WAITING d'une mise en attente.
     */
    const listNamed = async (boardId: ID, name: string) => {
      const wanted = name.trim().toLowerCase()
      const found = listsOfBoard(boardId).find(
        (item) => item.name.trim().toLowerCase() === wanted,
      )
      if (found) return found
      const created = makeList(
        boardId,
        name.trim(),
        positionAtEnd(listsOfBoard(boardId).map((item) => item.position)),
      )
      await repo.lists.put(created)
      apply({ lists: upsert(snap().lists, [created]) })
      return created
    }

    /**
     * REMINDER, créée juste à GAUCHE de THIS WEEK (demande user) : une liste
     * neuve se range en queue du tableau, donc tout à droite de la réserve.
     */
    const reminderList = async (boardId: ID) => {
      const lists = listsOfBoard(boardId)
      const found = lists.find(isReminderList)
      if (found) return found
      const week = lists.find(isThisWeekList)
      const before = week
        ? lists.filter((list) => list.position < week.position).pop()?.position
        : undefined
      const created = makeList(
        boardId,
        LIST_REMINDER,
        week
          ? positionBetween(before, week.position)
          : positionAtEnd(lists.map((list) => list.position)),
      )
      await repo.lists.put(created)
      apply({ lists: upsert(snap().lists, [created]) })
      return created
    }

    /**
     * Une carte datée de la réserve rejoint la liste que sa date commande
     * ([[lib/lists.ts]], `listForDue`). Renvoie `true` si elle a bougé.
     *
     * Hors de la réserve — ONGOING, l'attente — rien ne bouge : une carte
     * qu'on travaille ou qui attend un retour est là parce qu'on l'y a mise.
     */
    const routeByDate = async (card: Card, day: string) => {
      if (card.dueOn === null || card.archivedAt !== null || card.doneAt !== null) return false
      const from = snap().lists.find((list) => list.id === card.listId)
      if (!from || from.archivedAt !== null || !isRoutedList(from)) return false
      const wanted = listForDue(card.dueOn, day)
      if (from.name.trim().toLowerCase() === wanted.toLowerCase()) return false
      const target =
        wanted === LIST_REMINDER ? await reminderList(card.boardId) : await listNamed(card.boardId, wanted)
      if (target.id === card.listId) return false
      const fresh = snap().cards.find((item) => item.id === card.id) ?? card
      // Déjà échue : en tête, comme toute carte dont la date est arrivée.
      await placeCardAtIndex(
        fresh,
        target.id,
        card.dueOn <= day ? 0 : Number.MAX_SAFE_INTEGER,
      )
      return true
    }

    const placeCardAtIndex = async (card: Card, toListId: ID, targetIndex: number) => {
      const siblings = cardsOfList(toListId, card.id)
      const index = Math.max(0, Math.min(targetIndex, siblings.length))
      await placeCard(
        card,
        toListId,
        positionForIndex(
          siblings.map((sibling) => sibling.position),
          index,
        ),
      )
    }

    /**
     * Cocher (ou décocher) une carte : l'écriture, l'objectif qu'elle nourrit,
     * l'étape dont elle est née, et le rangement dans DONE.
     *
     * Ce n'est pas dans `setCardDone` parce qu'une validation de rappel aboutit
     * au même endroit : deux portes, un seul couloir.
     */
    const doneCard = async (card: Card, done: boolean) => {
      const next = { ...card, doneAt: done ? nowIso() : null, updatedAt: nowIso() }
      await repo.cards.put(next)
      apply({ cards: upsert(snap().cards, [next]) })
      await syncGoalOfCard(next.goalId)

      /*
       * L'étape qui a fait naître cette carte suit son sort : la cocher
       * coche l'étape, la décocher la décoche. Sans ce retour, il faudrait
       * pointer deux fois la même chose comme faite (demande user).
       */
      const origin = snap().cards.find((item) =>
        item.checklists.some((list) => list.items.some((entry) => entry.cardId === card.id)),
      )
      if (origin) {
        const marked: Card = {
          ...origin,
          checklists: origin.checklists.map((list) => ({
            ...list,
            items: list.items.map((entry) =>
              entry.cardId === card.id ? { ...entry, done } : entry,
            ),
          })),
          updatedAt: nowIso(),
        }
        await repo.cards.put(marked)
        apply({ cards: upsert(snap().cards, [marked]) })
      }

      // Terminée = elle remonte en tête de DONE, d'où qu'elle vienne.
      if (done) {
        const target = await listNamed(next.boardId, LIST_DONE)
        await placeCardAtIndex(next, target.id, 0)
        return
      }

      // Remise à faire : elle repart en tête de TODAY si elle était rangée
      // dans DONE. DONE ne s'affiche plus sur le tableau — l'y laisser, ce
      // serait la faire disparaître de l'écran sans rien dire.
      const from = snap().lists.find((item) => item.id === next.listId)
      if (from && isDoneList(from)) {
        const target = await listNamed(next.boardId, LIST_TODAY)
        await placeCardAtIndex(next, target.id, 0)
      }
    }

    /**
     * Valider (ou dévalider) UNE occurrence datée d'un rappel. Même raison
     * d'être ici que `doneCard` : cocher la carte née d'une échéance passe par
     * là, sans repasser par l'action publique.
     */
    const validateOccurrence = async (reminder: Reminder, on: string, done: boolean) => {
      const kept = reminder.doneOn.filter((day) => day !== on)
      // Élagage : un rappel quotidien accumulerait sinon des milliers de
      // dates. Au-delà d'un an, plus rien ne peut être en attente.
      const floor = addDays(today(), -400)
      const doneOn = (done ? [...kept, on] : kept).filter((day) => day >= floor).sort()
      const next = { ...reminder, doneOn, updatedAt: nowIso() }
      await repo.reminders.put(next)
      apply({ reminders: upsert(snap().reminders, [next]) })
    }

    return {
      /* ---------------------------------------------------------------- Tableaux */
      updateBoard: async (id, patch) => {
        const board = snap().boards.find((item) => item.id === id)
        if (!board) return
        const next = { ...board, ...patch, updatedAt: nowIso() }
        await repo.boards.put(next)
        apply({ boards: upsert(snap().boards, [next]) })
      },

      deleteBoard: async (id) => {
        const current = snap()
        const listIds = current.lists.filter((list) => list.boardId === id).map((list) => list.id)
        const doomedCards = current.cards.filter((card) => card.boardId === id)
        await Promise.all(
          doomedCards.map(async (card) => {
            const files = await repo.attachments.ofCard(card.id)
            await repo.attachments.removeMany(files.map((file) => file.id))
          }),
        )
        await repo.cards.removeMany(doomedCards.map((card) => card.id))
        await repo.lists.removeMany(listIds)
        await repo.wallpapers.remove(id)
        await repo.boards.remove(id)
        setWallpapers((prev) => {
          const { [id]: _removed, ...rest } = prev
          return rest
        })
        apply({
          boards: without(current.boards, [id]),
          lists: without(current.lists, listIds),
          cards: without(
            current.cards,
            doomedCards.map((card) => card.id),
          ),
        })
      },

      /* ------------------------------------------------------------------ Listes */
      createList: async (boardId, name) => {
        const list = makeList(
          boardId,
          name,
          positionAtEnd(listsOfBoard(boardId).map((item) => item.position)),
        )
        await repo.lists.put(list)
        apply({ lists: upsert(snap().lists, [list]) })
        return list
      },

      updateList: async (id, patch) => {
        const list = snap().lists.find((item) => item.id === id)
        if (!list) return
        const next = { ...list, ...patch, updatedAt: nowIso() }
        await repo.lists.put(next)
        apply({ lists: upsert(snap().lists, [next]) })
      },

      deleteList: async (id) => {
        const current = snap()
        const doomedCards = current.cards.filter((card) => card.listId === id)
        await Promise.all(
          doomedCards.map(async (card) => {
            const files = await repo.attachments.ofCard(card.id)
            await repo.attachments.removeMany(files.map((file) => file.id))
          }),
        )
        await repo.cards.removeMany(doomedCards.map((card) => card.id))
        await repo.lists.remove(id)
        apply({
          lists: without(current.lists, [id]),
          cards: without(
            current.cards,
            doomedCards.map((card) => card.id),
          ),
        })
      },

      moveList: async (id, targetIndex) => {
        const list = snap().lists.find((item) => item.id === id)
        if (!list) return
        const siblings = listsOfBoard(list.boardId, id)
        const index = Math.max(0, Math.min(targetIndex, siblings.length))
        const moved: List = {
          ...list,
          position: positionForIndex(
            siblings.map((sibling) => sibling.position),
            index,
          ),
          updatedAt: nowIso(),
        }
        const resulting = [...siblings, moved].sort(byPosition)
        await saveLists(
          needsRenumber(resulting.map((item) => item.position)) ? renumber(resulting) : [moved],
        )
      },

      /* ------------------------------------------------------------------ Cartes */
      createCard: async (boardId, listId, title, labelId) => {
        const base = makeCard(
          boardId,
          listId,
          title,
          positionAtEnd(cardsOfList(listId).map((item) => item.position)),
        )
        const card: Card = labelId ? { ...base, labelIds: [labelId] } : base
        await repo.cards.put(card)
        apply({ cards: upsert(snap().cards, [card]) })
        return card
      },

      /** `listId` et `position` sont ignorés ici : le placement passe par `moveCard`. */
      updateCard: async (id, patch) => {
        const card = snap().cards.find((item) => item.id === id)
        if (!card) return
        const { listId: _listId, position: _position, ...safe } = patch
        const next = { ...card, ...safe, updatedAt: nowIso() }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
        // Changer de rattachement touche DEUX objectifs : l'ancien perd la
        // contribution, le nouveau la gagne.
        if (card.goalId !== next.goalId) await syncGoalOfCard(card.goalId)
        await syncGoalOfCard(next.goalId)
        // La date commande le rangement : posée ou déplacée, la carte part
        // aussitôt dans la liste qu'elle désigne, sans attendre demain.
        if (next.dueOn !== card.dueOn) await routeByDate(next, today())
      },

      moveCard: async (id, toListId, targetIndex) => {
        const card = snap().cards.find((item) => item.id === id)
        if (card) await placeCardAtIndex(card, toListId, targetIndex)
      },

      /**
       * Placement par voisinage plutôt que par index : c'est ce qu'utilise le
       * glisser-déposer. Un index serait faux dès qu'un filtre masque des cartes,
       * alors que « entre celle-ci et celle-là » reste juste dans tous les cas.
       */
      moveCardBetween: async (id, toListId, beforeId, afterId) => {
        const current = snap()
        const card = current.cards.find((item) => item.id === id)
        if (!card) return
        const before = beforeId ? current.cards.find((item) => item.id === beforeId) : undefined
        const after = afterId ? current.cards.find((item) => item.id === afterId) : undefined
        await placeCard(card, toListId, positionBetween(before?.position, after?.position))
      },

      sendCardTo: async (id, listName, at) => {
        const card = snap().cards.find((item) => item.id === id)
        if (!card) return
        const target = await listNamed(card.boardId, listName)
        if (target.id === card.listId) return
        // `placeCardAtIndex` borne l'index : « très loin » = dernière place.
        await placeCardAtIndex(card, target.id, at === 'start' ? 0 : Number.MAX_SAFE_INTEGER)
      },

      /**
       * Le rond « terminée » de la carte. Il est le SEUL à faire foi : une
       * checklist complète ne termine pas la carte, et cocher la carte ne
       * coche pas ses étapes (demande user).
       */
      setCardDone: async (id, done) => {
        const card = snap().cards.find((item) => item.id === id)
        if (!card) return
        await doneCard(card, done)

        /*
         * L'échéance de rappel dont la carte est née suit le même sort : une
         * seule chose faite, un seul pointage. La comparaison coupe
         * l'aller-retour — sans elle, le rappel recocherait la carte, qui
         * revaliderait le rappel.
         */
        if (!card.reminderId || !card.reminderOn) return
        const reminder = snap().reminders.find((item) => item.id === card.reminderId)
        if (reminder && isValidated(reminder, card.reminderOn) !== done) {
          await validateOccurrence(reminder, card.reminderOn, done)
        }
      },

      duplicateCard: async (id, toListId) => {
        const source = snap().cards.find((item) => item.id === id)
        if (!source) return undefined
        // Dupliquer un MODÈLE, c'est se donner la tâche : la copie part en
        // haut de TODAY, et non à côté du modèle dont elle sort (demande user).
        // Une destination explicite — l'envoi depuis la barre du bas — passe
        // avant : inutile de faire naître un TODAY que personne n'a demandé.
        const toTop =
          toListId === undefined &&
          snap().lists.find((item) => item.id === source.listId)?.isTemplate === true
        const listId =
          toListId ?? (toTop ? (await listNamed(source.boardId, LIST_TODAY)).id : source.listId)
        const siblings = cardsOfList(listId).map((item) => item.position)
        const copy = makeCard(
          source.boardId,
          listId,
          source.title,
          toTop ? positionAtStart(siblings) : positionAtEnd(siblings),
        )
        // Tout est repris SAUF : les pièces jointes (les fichiers du bucket ne
        // sont pas dupliqués), l'état terminé, et la programmation — deux
        // copies qui s'enverraient toutes seules seraient une surprise.
        const next: Card = {
          ...copy,
          description: source.description,
          workPlan: source.workPlan,
          goalId: source.goalId,
          contribution: source.contribution,
          labelIds: [...source.labelIds],
          dueOn: source.dueOn,
          dueTime: source.dueTime,
          checklists: source.checklists.map((checklist) => ({
            ...checklist,
            id: newId(),
            items: checklist.items.map((item) => ({ ...item, id: newId(), done: false })),
          })),
        }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
        return next
      },

      createCardForGoal: async (goalId, listId) => {
        const goal = snap().goals.find((item) => item.id === goalId)
        const list = snap().lists.find((item) => item.id === listId)
        if (!goal || !list) return undefined

        // La carte porte ce qui MANQUE pour atteindre la cible : la cocher
        // termine l'objectif, ce qui est tout l'intérêt du lien. Au moins 1,
        // sinon une carte cochée ne ferait rien avancer du tout.
        const remaining = goalProgress(goal, snap().cards).remaining
        const card = makeCard(
          list.boardId,
          list.id,
          goal.title.trim() || 'Objectif sans titre',
          positionAtEnd(cardsOfList(list.id).map((item) => item.position)),
        )
        const next: Card = {
          ...card,
          goalId: goal.id,
          contribution: Math.max(1, remaining),
          // Le « pourquoi » de l'objectif suit la tâche : c'est ce qui donne
          // envie de la faire.
          description: goal.relevant.trim(),
          dueOn: goal.dueOn,
          // Les étapes deviennent une checklist : la tâche garde le découpage
          // de l'objectif, avec les dates et ce qui est déjà fait. C'est une
          // copie prise à la conversion — cocher un élément ici ne coche pas
          // l'étape d'origine ; c'est la carte entière qui porte l'objectif.
          checklists:
            goal.steps.length > 0
              ? [
                  {
                    ...makeChecklist('Étapes'),
                    items: goal.steps.map((step) => ({
                      id: newId(),
                      text: step.text,
                      done: step.done,
                      dueOn: step.dueOn,
                      dueTime: null,
                    })),
                  },
                ]
              : [],
        }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
        return next
      },

      setCardSchedule: async (id, schedule) => {
        const card = snap().cards.find((item) => item.id === id)
        if (!card) return
        const next = { ...card, schedule, updatedAt: nowIso() }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
      },

      createCardFromPart: async (cardId, title, origin) => {
        const parent = snap().cards.find((item) => item.id === cardId)
        if (!parent) return undefined
        const target = await listNamed(parent.boardId, LIST_TODAY)
        const born = makeCard(
          parent.boardId,
          target.id,
          title,
          positionAtStart(cardsOfList(target.id).map((item) => item.position)),
        )
        // L'étiquette suit : la carte issue d'un chantier reste dans sa famille.
        const next: Card = { ...born, labelIds: [...parent.labelIds] }
        await repo.cards.put(next)

        if (!origin) {
          apply({ cards: upsert(snap().cards, [next]) })
          return next
        }
        // L'étape retient la carte qu'elle a fait naître : c'est ce lien qui
        // permettra de la cocher quand la carte sera cochée.
        const marked: Card = {
          ...parent,
          checklists: parent.checklists.map((list) =>
            list.id === origin.checklistId
              ? {
                  ...list,
                  items: list.items.map((item) =>
                    item.id === origin.itemId ? { ...item, cardId: next.id } : item,
                  ),
                }
              : list,
          ),
          updatedAt: nowIso(),
        }
        await repo.cards.put(marked)
        apply({ cards: upsert(snap().cards, [next, marked]) })
        return next
      },

      holdChecklistItem: async (cardId, checklistId, itemId, hold) => {
        const boardId = snap().cards.find((item) => item.id === cardId)?.boardId
        if (!boardId) return
        const target = await listNamed(boardId, LIST_WAITING)
        // Relu APRÈS l'attente : la liste a pu naître entre-temps, et une
        // copie prise avant écraserait ce qui a changé dans l'intervalle.
        const parent = snap().cards.find((item) => item.id === cardId)
        const step = parent?.checklists
          .find((list) => list.id === checklistId)
          ?.items.find((item) => item.id === itemId)
        if (!parent || !step) return
        const waitingFields = {
          waiting: true,
          waitingReason: hold.reason.trim(),
          waitingUntil: hold.until,
          waitingTime: hold.until ? hold.time : null,
        }

        // Déjà une carte pour cette étape : c'est elle qui attend, pas une
        // jumelle qu'il faudrait cocher deux fois.
        const linked = step.cardId
          ? snap().cards.find((item) => item.id === step.cardId && item.archivedAt === null)
          : undefined
        if (linked) {
          const next: Card = { ...linked, ...waitingFields, updatedAt: nowIso() }
          await repo.cards.put(next)
          apply({ cards: upsert(snap().cards, [next]) })
          if (next.listId !== target.id) await placeCardAtIndex(next, target.id, 0)
          return
        }

        const born = makeCard(
          parent.boardId,
          target.id,
          `${parent.title.trim()} : ${step.text.trim()}`,
          positionAtStart(cardsOfList(target.id).map((item) => item.position)),
        )
        // L'étiquette suit, comme pour toute carte née d'une étape.
        const next: Card = { ...born, labelIds: [...parent.labelIds], ...waitingFields }
        await repo.cards.put(next)
        const marked: Card = {
          ...parent,
          checklists: parent.checklists.map((list) =>
            list.id === checklistId
              ? {
                  ...list,
                  items: list.items.map((item) =>
                    item.id === itemId ? { ...item, cardId: next.id } : item,
                  ),
                }
              : list,
          ),
          updatedAt: nowIso(),
        }
        await repo.cards.put(marked)
        apply({ cards: upsert(snap().cards, [next, marked]) })
      },

      createCardFromReminder: async (boardId, reminderId, on) => {
        const reminder = snap().reminders.find((item) => item.id === reminderId)
        if (!reminder) return undefined
        // Échéance déjà transformée : on rend la carte existante au lieu de
        // lui faire une jumelle. Une échéance, une tâche.
        const already = snap().cards.find(
          (item) =>
            item.reminderId === reminderId &&
            item.reminderOn === on &&
            item.archivedAt === null,
        )
        if (already) return already

        const target = await listNamed(boardId, LIST_TODAY)
        const born = makeCard(
          boardId,
          target.id,
          reminder.title,
          positionAtStart(cardsOfList(target.id).map((item) => item.position)),
        )
        // Tout ce que portait le rappel vient avec : la note devient la
        // description, les étiquettes restent, et l'échéance devient la date
        // de la carte — en retard, elle le dira d'elle-même.
        const next: Card = {
          ...born,
          description: reminder.note,
          labelIds: [...reminder.labelIds],
          dueOn: on,
          dueTime: reminder.at,
          reminderId,
          reminderOn: on,
        }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
        return next
      },

      setCardWaiting: async (id, waiting, reason = '') => {
        const card = snap().cards.find((item) => item.id === id)
        if (!card) return
        const next: Card = {
          ...card,
          waiting,
          // Raison et relance ne valent que pour l'attente en cours : elles
          // s'effacent avec elle.
          waitingReason: waiting ? reason.trim() : '',
          waitingUntil: waiting ? card.waitingUntil : null,
          waitingTime: waiting ? card.waitingTime : null,
          updatedAt: nowIso(),
        }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
        // Mise en attente = la carte rejoint WAITING, en haut. En sortir ne la
        // ramène nulle part : seul le user sait où elle doit reprendre.
        if (!waiting) return
        const target = await listNamed(next.boardId, LIST_WAITING)
        if (target.id !== next.listId) await placeCardAtIndex(next, target.id, 0)
      },

      sendModelNow: async (id) => {
        const card = snap().cards.find((item) => item.id === id)
        if (!card?.schedule) return
        await sendCopy(card, card.schedule)
        const next = {
          ...card,
          schedule: { ...card.schedule, lastRunOn: today() },
          updatedAt: nowIso(),
        }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
      },

      /**
       * Balaie les modèles dont la date est venue. Appelé à l'ouverture de
       * l'application : rien ne tourne en tâche de fond, c'est le seul
       * rendez-vous possible — même contrainte que pour les rappels.
       */
      runDueSchedules: async () => {
        const day = today()
        let sent = 0
        for (const card of snap().cards) {
          const schedule = card.schedule
          if (!schedule || card.archivedAt !== null) continue
          if (!isDue(schedule, day)) continue

          await sendCopy(card, schedule)
          sent += 1

          // Envoi unique → il s'éteint ; récurrent → on saute à la prochaine
          // date FUTURE, donc une seule copie même après une longue absence.
          const nextOn = afterRun(schedule, day)
          const fresh = snap().cards.find((item) => item.id === card.id) ?? card
          const next: Card = {
            ...fresh,
            schedule: {
              ...schedule,
              nextOn: nextOn ?? schedule.nextOn,
              active: nextOn !== null,
              lastRunOn: schedule.nextOn,
            },
            updatedAt: nowIso(),
          }
          await repo.cards.put(next)
          apply({ cards: upsert(snap().cards, [next]) })
        }
        return sent
      },

      /**
       * Minuit : ce qui attendait dans TOMORROW passe dans TODAY.
       *
       * **Rien n'est marqué nulle part** — la règle tient dans
       * [[lib/lists.ts]], `movesToToday`. D'où trois propriétés qu'un drapeau
       * « déjà fait aujourd'hui » n'aurait pas : deux appareils calculent le
       * même résultat, une semaine d'absence ne rattrape rien en double, et
       * une carte déposée dans TOMORROW à 00 h 30 attend bien le lendemain au
       * lieu de filer aussitôt.
       */
      drainTomorrow: async () => {
        const day = today()
        let moved = 0
        for (const board of snap().boards) {
          const source = listsOfBoard(board.id).find(isTomorrowList)
          if (!source) continue
          const due = cardsOfList(source.id).filter((card) => movesToToday(card, day))
          if (due.length === 0) continue

          const target = await listNamed(board.id, LIST_TODAY)
          const now = new Date()
          let head = 0
          for (const card of due) {
            // En queue de TODAY, dans l'ordre où elles s'affichaient : ce qui
            // traînait d'hier garde sa place en tête, le plan du jour suit.
            // Sauf l'échu : une carte dont l'échéance est arrivée passe en
            // tête. Le trajet de minuit la marque « touchée » après son
            // échéance — `liftDueCards` ne la remonterait plus.
            const expired = expiredAt(card, now) !== null
            await placeCardAtIndex(card, target.id, expired ? head++ : Number.MAX_SAFE_INTEGER)
            moved += 1
          }
        }
        return moved
      },

      /**
       * L'échéance arrivée fait remonter la carte en tête de sa liste
       * (demande user) : à l'heure dite, ou au début du jour sans heure.
       *
       * Une fois, pas à chaque passage : seulement si la carte n'a pas bougé
       * depuis l'échéance (`updatedAt` antérieur). Remontée puis redescendue
       * à la main, elle reste où on l'a mise. TOMORROW est laissée de côté :
       * elle se vide à minuit, l'échu en tête de TODAY (`drainTomorrow`).
       */
      liftDueCards: async () => {
        const now = new Date()
        const lists = new Map(snap().lists.map((list) => [list.id, list]))
        const due = snap()
          .cards.flatMap((card) => {
            if (card.archivedAt !== null) return []
            const moment = expiredAt(card, now)
            if (!moment || new Date(card.updatedAt) >= moment) return []
            const list = lists.get(card.listId)
            if (!list || list.archivedAt !== null || isTomorrowList(list) || isDoneList(list)) {
              return []
            }
            return [{ card, moment }]
          })
          // Dans l'ordre où elles sont échues : la dernière arrivée finit en
          // tête, comme si chacune avait été remontée à son heure.
          .sort((a, b) => a.moment.getTime() - b.moment.getTime())
        for (const { card } of due) {
          const fresh = snap().cards.find((item) => item.id === card.id)
          if (!fresh) continue
          if (cardsOfList(fresh.listId)[0]?.id === fresh.id) {
            // Déjà en tête : rien à déplacer, mais la remontée est faite.
            // Non marquée, une carte posée au-dessus plus tard la ferait
            // remonter de nouveau.
            await saveCards([{ ...fresh, updatedAt: nowIso() }])
          } else {
            await placeCardAtIndex(fresh, fresh.listId, 0)
          }
        }
        return due.length
      },

      /**
       * Range le tableau par dates : chaque carte datée de la réserve rejoint
       * la liste que son échéance désigne, à mesure qu'elle approche
       * (demande user). Au rendez-vous du jour, et dès qu'une date change.
       *
       * La section REMINDER naît au passage, même vide : c'est elle qui tient
       * ce qui est encore loin.
       */
      routeByDue: async () => {
        const day = today()
        let moved = 0
        for (const board of snap().boards) {
          const lists = listsOfBoard(board.id)
          // Un tableau qui n'a ni TODAY ni THIS WEEK ne suit pas cette
          // convention : on ne lui impose pas une section de plus.
          if (!lists.some(isTodayList) && !lists.some(isThisWeekList)) continue
          await reminderList(board.id)
          const dated = snap().cards.filter(
            (card) => card.boardId === board.id && card.dueOn !== null,
          )
          for (const card of dated) {
            if (await routeByDate(card, day)) moved += 1
          }
        }
        return moved
      },

      archiveCard: async (id) => {
        const card = snap().cards.find((item) => item.id === id)
        if (!card) return
        const next = { ...card, archivedAt: nowIso(), updatedAt: nowIso() }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
        // Une carte archivée ne compte plus : l'objectif peut retomber.
        await syncGoalOfCard(next.goalId)
      },

      deleteCard: async (id) => {
        // Relevé AVANT la suppression : après, la carte n'est plus là pour le dire.
        const goalId = snap().cards.find((item) => item.id === id)?.goalId ?? null
        const files = await repo.attachments.ofCard(id)
        await repo.attachments.removeMany(files.map((file) => file.id))
        await repo.cards.remove(id)
        apply({ cards: without(snap().cards, [id]) })
        await syncGoalOfCard(goalId)
      },

      /* -------------------------------------------------------------- Checklists */
      addChecklist: async (cardId, title = 'Checklist') => {
        const card = snap().cards.find((item) => item.id === cardId)
        if (!card) return undefined
        const checklist = makeChecklist(title)
        const next = { ...card, checklists: [...card.checklists, checklist], updatedAt: nowIso() }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
        return checklist
      },

      renameChecklist: async (cardId, checklistId, title) => {
        await patchChecklists(cardId, (lists) =>
          lists.map((checklist) =>
            checklist.id === checklistId
              ? { ...checklist, title: title.trim() || checklist.title }
              : checklist,
          ),
        )
      },

      removeChecklist: async (cardId, checklistId) => {
        await patchChecklists(cardId, (lists) =>
          lists.filter((checklist) => checklist.id !== checklistId),
        )
      },

      addChecklistItem: async (cardId, checklistId, text) => {
        if (!text.trim()) return
        await patchChecklists(cardId, (lists) =>
          lists.map((checklist) =>
            checklist.id === checklistId
              ? { ...checklist, items: [...checklist.items, makeChecklistItem(text)] }
              : checklist,
          ),
        )
      },

      addChecklistItems: async (cardId, checklistId, texts) => {
        const clean = texts.map((text) => text.trim()).filter(Boolean)
        if (clean.length === 0) return
        // Une seule écriture pour toute la liste : dix étapes collées ne font
        // pas dix allers-retours en base.
        await patchChecklists(cardId, (lists) =>
          lists.map((checklist) =>
            checklist.id === checklistId
              ? { ...checklist, items: [...checklist.items, ...clean.map(makeChecklistItem)] }
              : checklist,
          ),
        )
      },

      updateChecklistItem: async (cardId, checklistId, itemId, patch) => {
        await patchChecklists(cardId, (lists) =>
          lists.map((checklist) =>
            checklist.id === checklistId
              ? {
                  ...checklist,
                  items: checklist.items.map((item) =>
                    item.id === itemId ? { ...item, ...patch } : item,
                  ),
                }
              : checklist,
          ),
        )
      },

      removeChecklistItem: async (cardId, checklistId, itemId) => {
        await patchChecklists(cardId, (lists) =>
          lists.map((checklist) =>
            checklist.id === checklistId
              ? { ...checklist, items: checklist.items.filter((item) => item.id !== itemId) }
              : checklist,
          ),
        )
      },

      /* -------------------------------------------------------------- Étiquettes */
      /* ------------------------------------------------------ Routines */
      createRoutine: async (title) => {
        const routine = makeRoutine(
          title,
          positionAtEnd(snap().routines.map((item) => item.position)),
        )
        await repo.routines.put(routine)
        apply({ routines: upsert(snap().routines, [routine]) })
        return routine
      },

      updateRoutine: async (id, patch) => {
        const routine = snap().routines.find((item) => item.id === id)
        if (!routine) return
        const next = { ...routine, ...patch, updatedAt: nowIso() }
        await repo.routines.put(next)
        apply({ routines: upsert(snap().routines, [next]) })
      },

      deleteRoutine: async (id) => {
        await repo.routines.remove(id)
        apply({ routines: snap().routines.filter((item) => item.id !== id) })
      },

      /* ---------------------------------------------------- Régularité */
      createHabit: async (title, scope, targetDays) => {
        const habit = makeHabit(
          title,
          scope,
          targetDays,
          positionAtEnd(
            snap()
              .habits.filter((item) => item.scope === scope)
              .map((item) => item.position),
          ),
        )
        await repo.habits.put(habit)
        apply({ habits: upsert(snap().habits, [habit]) })
        return habit
      },

      updateHabit: async (id, patch) => {
        const habit = snap().habits.find((item) => item.id === id)
        if (!habit) return
        const next = { ...habit, ...patch, updatedAt: nowIso() }
        await repo.habits.put(next)
        apply({ habits: upsert(snap().habits, [next]) })
      },

      toggleHabitDay: async (id, day) => {
        const habit = snap().habits.find((item) => item.id === id)
        if (!habit) return
        const missed = habit.missedDays.includes(day)
          ? habit.missedDays.filter((item) => item !== day)
          : [...habit.missedDays, day].sort()
        const next = { ...habit, missedDays: missed, updatedAt: nowIso() }
        await repo.habits.put(next)
        apply({ habits: upsert(snap().habits, [next]) })
      },

      setHabitArchived: async (id, archived) => {
        const habit = snap().habits.find((item) => item.id === id)
        if (!habit) return
        const next = { ...habit, archivedAt: archived ? nowIso() : null, updatedAt: nowIso() }
        await repo.habits.put(next)
        apply({ habits: upsert(snap().habits, [next]) })
      },

      restartHabit: async (id) => {
        const habit = snap().habits.find((item) => item.id === id)
        if (!habit) return
        // Les échecs passés ne servent plus à rien : la série repart propre.
        const next = {
          ...habit,
          startedOn: today(),
          missedDays: [],
          archivedAt: null,
          updatedAt: nowIso(),
        }
        await repo.habits.put(next)
        apply({ habits: upsert(snap().habits, [next]) })
      },

      deleteHabit: async (id) => {
        await repo.habits.remove(id)
        apply({ habits: snap().habits.filter((item) => item.id !== id) })
      },

      /* ---------------------------------------------------------------- Notes */
      createNoteCategory: async (name, color) => {
        const category: NoteCategory = {
          id: newId(),
          name: name.trim() || 'Sans nom',
          color,
          position: positionAtEnd(snap().noteCategories.map((item) => item.position)),
          createdAt: nowIso(),
        }
        await repo.noteCategories.put(category)
        apply({ noteCategories: upsert(snap().noteCategories, [category]) })
        return category
      },

      updateNoteCategory: async (id, patch) => {
        const category = snap().noteCategories.find((item) => item.id === id)
        if (!category) return
        const next = { ...category, ...patch }
        await repo.noteCategories.put(next)
        apply({ noteCategories: upsert(snap().noteCategories, [next]) })
      },

      deleteNoteCategory: async (id) => {
        const current = snap()
        // La base détache déjà (on delete set null) ; l'affichage doit suivre,
        // sinon les notes garderaient une catégorie fantôme jusqu'au rechargement.
        const orphans = current.notes
          .filter((note) => note.categoryId === id)
          .map((note) => ({ ...note, categoryId: null }))
        await repo.noteCategories.remove(id)
        apply({
          noteCategories: current.noteCategories.filter((item) => item.id !== id),
          notes: upsert(current.notes, orphans),
        })
      },

      createNote: async (categoryId) => {
        const at = nowIso()
        const note: Note = {
          id: newId(),
          categoryId,
          title: '',
          body: '',
          // En tête : la dernière écrite est celle qu'on relit.
          position: positionAtStart(snap().notes.map((item) => item.position)),
          archivedAt: null,
          createdAt: at,
          updatedAt: at,
        }
        await repo.notes.put(note)
        apply({ notes: upsert(snap().notes, [note]) })
        return note
      },

      updateNote: async (id, patch) => {
        const note = snap().notes.find((item) => item.id === id)
        if (!note) return
        const next = { ...note, ...patch, updatedAt: nowIso() }
        await repo.notes.put(next)
        apply({ notes: upsert(snap().notes, [next]) })
      },

      setNoteArchived: async (id, archived) => {
        const note = snap().notes.find((item) => item.id === id)
        if (!note) return
        const next = { ...note, archivedAt: archived ? nowIso() : null, updatedAt: nowIso() }
        await repo.notes.put(next)
        apply({ notes: upsert(snap().notes, [next]) })
      },

      deleteNote: async (id) => {
        await repo.notes.remove(id)
        apply({ notes: snap().notes.filter((item) => item.id !== id) })
      },

      createLabel: async (name, color) => {
        const label = makeLabel(name, color)
        await repo.labels.put(label)
        apply({ labels: upsert(snap().labels, [label]) })
      },

      updateLabel: async (id, patch) => {
        const label = snap().labels.find((item) => item.id === id)
        if (!label) return
        const next = { ...label, ...patch }
        await repo.labels.put(next)
        apply({ labels: upsert(snap().labels, [next]) })
      },

      deleteLabel: async (id) => {
        const current = snap()
        // Sans ce détachement, les cartes garderaient un identifiant fantôme.
        const touched = current.cards
          .filter((card) => card.labelIds.includes(id))
          .map((card) => ({
            ...card,
            labelIds: card.labelIds.filter((labelId) => labelId !== id),
            updatedAt: nowIso(),
          }))
        if (touched.length > 0) await repo.cards.putMany(touched)
        await repo.labels.remove(id)
        apply({
          labels: without(current.labels, [id]),
          cards: upsert(current.cards, touched),
        })
      },

      toggleCardLabel: async (cardId, labelId) => {
        const card = snap().cards.find((item) => item.id === cardId)
        if (!card) return
        // Une seule étiquette par carte (règle user) : en choisir une remplace
        // celle d'avant. Re-cliquer la sienne la retire, pour corriger une
        // erreur de frappe sans détour.
        const only = card.labelIds.length === 1 && card.labelIds[0] === labelId
        const next = {
          ...card,
          labelIds: only ? [] : [labelId],
          updatedAt: nowIso(),
        }
        await repo.cards.put(next)
        apply({ cards: upsert(snap().cards, [next]) })
      },

      /* --------------------------------------------------------------- Objectifs */
      createGoal: async (category, period = 'monthly', window = periodWindow(period), kind = 'smart') => {
        // L'objectif naît calé sur la fenêtre de sa période — celle affichée
        // si l'on crée depuis une période passée ou à venir.
        const goal = makeGoal(category, positionAtEnd(snap().goals.map((item) => item.position)), {
          period,
          kind,
          startsOn: window.from,
          dueOn: window.to,
          // « Simple » est binaire : une unité à faire, dès la création.
          target: kind === 'simple' ? 1 : 0,
        })
        await repo.goals.put(goal)
        apply({ goals: upsert(snap().goals, [goal]) })
        return goal
      },

      updateGoal: async (id, patch) => {
        const goal = snap().goals.find((item) => item.id === id)
        if (!goal) return
        const next = { ...goal, ...patch, updatedAt: nowIso() }
        await repo.goals.put(next)
        apply({ goals: upsert(snap().goals, [next]) })
        await syncParentStep(next)
      },

      promoteStep: async (goalId, stepId, period) => {
        const parent = snap().goals.find((item) => item.id === goalId)
        const step = parent?.steps.find((item) => item.id === stepId)
        if (!parent || !step) return undefined

        // La fenêtre se choisit autour de la date de l'étape quand elle en a
        // une : promouvoir « 13 sept. » en hebdo doit viser CETTE semaine-là.
        const window = periodWindow(period, step.dueOn ?? today())
        const goal = makeGoal(
          parent.category,
          positionAtEnd(snap().goals.map((item) => item.position)),
          {
            period,
            kind: 'simple',
            title: step.text,
            startsOn: window.from,
            // L'échéance de l'étape prime, si elle tombe dans la fenêtre.
            dueOn:
              step.dueOn && step.dueOn >= window.from && step.dueOn <= window.to
                ? step.dueOn
                : window.to,
            target: 1,
            manualProgress: step.done ? 1 : 0,
            sourceGoalId: parent.id,
            sourceStepId: step.id,
          },
        )
        const nextParent: Goal = {
          ...parent,
          steps: parent.steps.map((item) =>
            item.id === stepId ? { ...item, goalId: goal.id } : item,
          ),
          updatedAt: nowIso(),
        }
        await repo.goals.put(goal)
        await repo.goals.put(nextParent)
        apply({ goals: upsert(snap().goals, [goal, nextParent]) })
        return goal
      },

      deleteGoal: async (id) => {
        const current = snap()
        // Les tâches survivent à leur objectif : on les détache, on ne les tue pas.
        const touched = current.cards
          .filter((card) => card.goalId === id)
          .map((card) => ({ ...card, goalId: null, updatedAt: nowIso() }))
        if (touched.length > 0) await repo.cards.putMany(touched)

        // Objectif issu d'une étape : le lien s'efface chez le parent, sinon
        // la pastille « ↗ » survivrait à l'objectif qu'elle désigne.
        const parent = current.goals.find((goal) => goal.steps.some((step) => step.goalId === id))
        const parentNext: Goal | null = parent
          ? {
              ...parent,
              steps: parent.steps.map((step) => (step.goalId === id ? { ...step, goalId: null } : step)),
              updatedAt: nowIso(),
            }
          : null
        if (parentNext) await repo.goals.put(parentNext)

        await repo.goals.remove(id)
        const remaining = without(current.goals, [id])
        apply({
          goals: parentNext ? upsert(remaining, [parentNext]) : remaining,
          cards: upsert(current.cards, touched),
        })
      },

      /* ----------------------------------------------------------- Pièces jointes */
      readAttachments: (cardId) => repo.attachments.ofCard(cardId),

      addAttachment: async (cardId, file) => {
        if (file.size > MAX_ATTACHMENT_BYTES) {
          throw new Error(
            `« ${file.name} » pèse ${(file.size / 1024 / 1024).toFixed(1)} Mo, au-delà de la limite de ${MAX_ATTACHMENT_BYTES / 1024 / 1024} Mo.`,
          )
        }
        await repo.attachments.add(cardId, file)
        const card = snap().cards.find((item) => item.id === cardId)
        if (card) {
          const next = {
            ...card,
            attachmentCount: card.attachmentCount + 1,
            updatedAt: nowIso(),
          }
          await repo.cards.put(next)
          apply({ cards: upsert(snap().cards, [next]) })
        }
      },

      removeAttachment: async (cardId, attachmentId) => {
        await repo.attachments.remove(attachmentId)
        const card = snap().cards.find((item) => item.id === cardId)
        if (card) {
          const next = {
            ...card,
            attachmentCount: Math.max(0, card.attachmentCount - 1),
            updatedAt: nowIso(),
          }
          await repo.cards.put(next)
          apply({ cards: upsert(snap().cards, [next]) })
        }
      },

      /* ------------------------------------------------------------------ Rappels */
      createReminder: async (draft) => {
        // Horodaté à la validation, pas à l'ouverture de la fiche.
        const at = nowIso()
        const reminder = { ...draft, title: draft.title.trim(), createdAt: at, updatedAt: at }
        await repo.reminders.put(reminder)
        apply({ reminders: upsert(snap().reminders, [reminder]) })
        return reminder
      },

      updateReminder: async (id, patch) => {
        const reminder = snap().reminders.find((item) => item.id === id)
        if (!reminder) return
        const next = { ...reminder, ...patch, updatedAt: nowIso() }
        await repo.reminders.put(next)
        apply({ reminders: upsert(snap().reminders, [next]) })
      },

      setReminderDone: async (id, on, done) => {
        const reminder = snap().reminders.find((item) => item.id === id)
        if (!reminder) return
        await validateOccurrence(reminder, on, done)

        // La carte née de cette échéance se coche avec elle — même règle, même
        // garde-fou contre l'aller-retour que dans `setCardDone`.
        const card = snap().cards.find(
          (item) =>
            item.reminderId === id && item.reminderOn === on && item.archivedAt === null,
        )
        if (card && (card.doneAt !== null) !== done) await doneCard(card, done)
      },

      deleteReminder: async (id) => {
        await repo.reminders.remove(id)
        apply({ reminders: without(snap().reminders, [id]) })
      },

      /* -------------------------------------------------------------- Fond d'écran */
      loadWallpaper: async (boardId) => {
        if (wallpaperLoads.current.has(boardId)) return
        wallpaperLoads.current.add(boardId)
        const url = await repo.wallpapers.get(boardId)
        setWallpapers((prev) => ({ ...prev, [boardId]: url }))
      },

      setWallpaper: async (boardId, file) => {
        const blob = await prepareWallpaper(file)
        const url = await repo.wallpapers.put(boardId, blob)
        setWallpapers((prev) => ({ ...prev, [boardId]: url }))
      },

      clearWallpaper: async (boardId) => {
        await repo.wallpapers.remove(boardId)
        setWallpapers((prev) => ({ ...prev, [boardId]: null }))
      },

      /* ----------------------------------------------------------------- Réglages */
      resetAll: async () => {
        await repo.wipe()
        setWallpapers({})
        wallpaperLoads.current.clear()
        // Sans ce drapeau, le jeu de démonstration reviendrait au rechargement.
        await markSeeded()
        const board = makeBoard('Mon tableau', '🗂️', 1000)
        const seedLists = [
          makeList(board.id, 'À faire', 1000),
          makeList(board.id, 'En cours', 2000),
          makeList(board.id, 'Terminé', 3000, { color: 'green' }),
        ]
        await repo.boards.put(board)
        await repo.lists.putMany(seedLists)
        snapRef.current = {
          noteCategories: [],
          notes: [],
          habits: [],
          routines: [],
          boards: [board],
          lists: seedLists,
          cards: [],
          labels: [],
          goals: [],
          reminders: [],
        }
        setSnapshot(snapRef.current)
      },
    }
  }, [apply])

  actionsRef.current = actions

  /** Les actions exposées sont enrobées : une erreur remonte à l'écran au lieu de disparaître. */
  const guarded = useMemo(() => {
    const out: Record<string, unknown> = {}
    for (const [name, fn] of Object.entries(actions)) {
      out[name] = (...args: unknown[]) =>
        guard(() => (fn as (...a: unknown[]) => Promise<unknown>)(...args))
    }
    return out as unknown as Omit<
      Store,
      keyof Snapshot | 'ready' | 'error' | 'dismissError' | 'wallpapers'
    >
  }, [actions, guard])

  const value = useMemo<Store>(
    () => ({
      ready,
      error,
      dismissError: () => setError(null),
      wallpapers,
      ...snapshot,
      ...guarded,
    }),
    [ready, error, wallpapers, snapshot, guarded],
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): Store {
  const value = useContext(StoreContext)
  if (!value) throw new Error('useStore doit être utilisé dans <StoreProvider>.')
  return value
}

function describe(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  return String(cause)
}
