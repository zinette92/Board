/**
 * Les objectifs de régularité : une série de jours tenue, et ce qui la casse.
 *
 * Le parti pris tient en une phrase : **rien n'est stocké du compteur**. On
 * garde le jour de départ et la liste des journées ratées ; le reste se
 * recalcule. Pas de tâche de fond qui coche la case du jour, pas de compteur
 * qui dérive si l'outil n'est pas ouvert pendant une semaine — la série est
 * toujours juste, y compris après trois mois d'absence.
 *
 * La règle de rupture (choisie par le user) : **une journée ratée est
 * pardonnée, deux qui se suivent remettent à zéro.** La journée pardonnée ne
 * compte pas pour autant comme un jour tenu — elle ne détruit simplement pas
 * ce qui précède.
 */

import { addDays, today } from './dates'
import type { Habit } from './types'

/** Au-delà, on arrête de remonter le temps : dix ans de série n'existent pas. */
const MAX_DAYS = 3650

export type HabitProgress = {
  /** Jours tenus depuis le début de la série EN COURS. */
  count: number
  /** Premier jour de la série en cours. */
  seriesStart: string
  /** La cible est atteinte. */
  reached: boolean
  /** Combien de fois la série est repartie de zéro depuis la création. */
  restarts: number
}

export function habitProgress(habit: Habit, day = today()): HabitProgress {
  const missed = new Set(habit.missedDays)
  let seriesStart = habit.startedOn
  let restarts = 0
  let count = 0

  let cursor = habit.startedOn
  for (let step = 0; cursor <= day && step < MAX_DAYS; step += 1) {
    if (missed.has(cursor)) {
      const previous = addDays(cursor, -1)
      // Deux échecs collés — et le premier appartient bien à la série en
      // cours, sinon il a déjà servi à la rupture précédente.
      if (missed.has(previous) && previous >= seriesStart) {
        seriesStart = addDays(cursor, 1)
        restarts += 1
        count = 0
      }
      // Échec isolé : la série survit, mais la journée ne compte pas.
    } else {
      count += 1
    }
    cursor = addDays(cursor, 1)
  }

  return { count, seriesStart, reached: count >= habit.targetDays, restarts }
}

export type DayState = 'done' | 'missed' | 'outside'

/** L'état d'une journée : tenue, ratée, ou hors de la série (avant le départ). */
export function dayState(habit: Habit, day: string, now = today()): DayState {
  if (day < habit.startedOn || day > now) return 'outside'
  return habit.missedDays.includes(day) ? 'missed' : 'done'
}

/** Les `span` derniers jours, le plus ancien d'abord, pour la bande de cases. */
export function lastDays(span: number, now = today()): string[] {
  return Array.from({ length: span }, (_, index) => addDays(now, index - span + 1))
}

/** Le nombre de jours saisi est-il utilisable ? */
export function cleanTargetDays(raw: string | number): number | null {
  const value = typeof raw === 'number' ? raw : Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(value) || value < 1 || value > 3650) return null
  return Math.floor(value)
}
