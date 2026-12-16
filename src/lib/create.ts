/** Fabriques : un seul endroit décide des valeurs par défaut d'une entité neuve. */

import { endOfMonth, today } from './dates'
import { newId, nowIso } from './id'
import { POSITION_STEP } from './ordering'
import type {
  Board,
  Card,
  Checklist,
  ChecklistItem,
  Goal,
  GoalCategory,
  GoalMilestone,
  Habit,
  HabitScope,
  ID,
  Label,
  LabelColor,
  List,
  Reminder,
  Routine,
} from './types'

export function makeBoard(name: string, emoji = '🗂️', position = POSITION_STEP): Board {
  const at = nowIso()
  return {
    id: newId(),
    name: name.trim() || 'Nouveau tableau',
    emoji,
    position,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  }
}

export function makeList(
  boardId: ID,
  name: string,
  position: number,
  options: {
    isDone?: boolean
    wipLimit?: number
    color?: LabelColor | null
    isTemplate?: boolean
  } = {},
): List {
  const at = nowIso()
  return {
    id: newId(),
    boardId,
    name: name.trim() || 'Nouvelle liste',
    position,
    isDone: options.isDone ?? false,
    isTemplate: options.isTemplate ?? false,
    wipLimit: options.wipLimit ?? 0,
    color: options.color ?? null,
    collapsed: false,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  }
}

export function makeCard(boardId: ID, listId: ID, title: string, position: number): Card {
  const at = nowIso()
  return {
    id: newId(),
    boardId,
    listId,
    title: title.trim() || 'Nouvelle tâche',
    description: '',
    workPlan: '',
    workPages: [],
    position,
    goalId: null,
    contribution: 1,
    labelIds: [],
    priority: 'normal',
    dueOn: null,
    dueTime: null,
    doneAt: null,
    waiting: false,
    waitingReason: '',
    waitingUntil: null,
    waitingTime: null,
    checklists: [],
    reminderId: null,
    reminderOn: null,
    attachmentCount: 0,
    schedule: null,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  }
}

/**
 * Une routine neuve : tous les jours, sans étape. Les étapes se posent
 * ensuite, une à une — personne n'écrit sa routine d'un seul jet.
 */
export function makeRoutine(title: string, position: number): Routine {
  const at = nowIso()
  return {
    id: newId(),
    title: title.trim() || 'Nouvelle routine',
    labelId: null,
    steps: [],
    frequency: { kind: 'daily' },
    position,
    archivedAt: null,
    createdAt: at,
    updatedAt: at,
  }
}

/**
 * Un objectif de régularité neuf : la série démarre aujourd'hui, et la
 * journée en cours compte déjà — on ne commence pas à zéro le jour où l'on
 * s'y met.
 */
export function makeHabit(
  title: string,
  scope: HabitScope,
  targetDays: number,
  position: number,
): Habit {
  const at = nowIso()
  return {
    id: newId(),
    title: title.trim() || 'Sans titre',
    scope,
    targetDays,
    startedOn: today(),
    missedDays: [],
    position,
    archivedAt: null,
    createdAt: at,
    updatedAt: at,
  }
}

export function makeLabel(name: string, color: string): Label {
  return { id: newId(), name: name.trim(), color, createdAt: nowIso() }
}

/**
 * Un objectif naît volontairement incomplet : les cinq critères SMART sont
 * vides et l'interface montre lesquels manquent. Seules les dates ont un défaut
 * utile — du jour à la fin du mois courant.
 */
export function makeGoal(
  category: GoalCategory = 'personal',
  position = POSITION_STEP,
  overrides: Partial<Goal> = {},
): Goal {
  const at = nowIso()
  const start = today()
  return {
    id: newId(),
    title: '',
    specific: '',
    metric: '',
    target: 0,
    unit: '',
    manualProgress: 0,
    achievable: '',
    relevant: '',
    startsOn: start,
    dueOn: endOfMonth(start),
    milestones: [],
    category,
    period: 'monthly',
    kind: 'smart',
    steps: [],
    sourceGoalId: null,
    sourceStepId: null,
    status: 'active',
    position,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  }
}

export function makeMilestone(target: number, dueOn: string, label = ''): GoalMilestone {
  return { id: newId(), label, target, dueOn }
}

export function makeReminder(title = ''): Reminder {
  const at = nowIso()
  return {
    id: newId(),
    title,
    note: '',
    domain: 'personal',
    labelIds: [],
    startsOn: today(),
    at: '09:00',
    // Rappel unique par défaut : le cas le plus courant.
    repeat: null,
    leadDays: 0,
    active: true,
    doneOn: [],
    skipOn: [],
    extraOn: [],
    notifiedOn: null,
    createdAt: at,
    updatedAt: at,
  }
}

export function makeChecklistItem(text: string): ChecklistItem {
  return { id: newId(), text: text.trim(), done: false, dueOn: null, dueTime: null }
}

export function makeChecklist(title = 'Checklist'): Checklist {
  return { id: newId(), title, items: [] }
}
