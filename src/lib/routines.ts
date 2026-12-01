/**
 * Les routines : une suite d'étapes minutées, et le rythme auquel on la tient.
 *
 * Le temps total n'est jamais stocké — il se somme à l'affichage. Une étape
 * dont la durée change ne laisse donc aucun total périmé derrière elle.
 */

import { newId } from './id'
import type { Routine, RoutineFrequency, RoutineStep } from './types'

/** Lundi en tête : c'est l'ordre d'une semaine, pas celui de `Date.getDay()`. */
export const WEEKDAYS: { value: number; short: string; name: string }[] = [
  { value: 1, short: 'L', name: 'Lundi' },
  { value: 2, short: 'M', name: 'Mardi' },
  { value: 3, short: 'M', name: 'Mercredi' },
  { value: 4, short: 'J', name: 'Jeudi' },
  { value: 5, short: 'V', name: 'Vendredi' },
  { value: 6, short: 'S', name: 'Samedi' },
  { value: 7, short: 'D', name: 'Dimanche' },
]

export function makeRoutineStep(title = ''): RoutineStep {
  return { id: newId(), title, minutes: 5 }
}

/** Le temps total de la routine, en minutes. */
export function routineMinutes(routine: Routine): number {
  return routine.steps.reduce((total, step) => total + Math.max(0, step.minutes), 0)
}

/** 45 → « 45 min » ; 70 → « 1 h 10 » ; 120 → « 2 h ». */
export function formatMinutes(total: number): string {
  if (total <= 0) return '0 min'
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  if (hours === 0) return `${minutes} min`
  if (minutes === 0) return `${hours} h`
  return `${hours} h ${String(minutes).padStart(2, '0')}`
}

/** Le rythme, en une poignée de mots. */
export function frequencyLabel(frequency: RoutineFrequency): string {
  switch (frequency.kind) {
    case 'daily':
      return 'Tous les jours'
    case 'weekdays': {
      const picked = WEEKDAYS.filter((day) => frequency.days.includes(day.value))
      if (picked.length === 0) return 'Aucun jour choisi'
      if (picked.length === 7) return 'Tous les jours'
      return picked.map((day) => day.name.slice(0, 3)).join(' · ')
    }
    case 'perWeek':
      return `${frequency.count}×/semaine`
    case 'perMonth':
      return `${frequency.count}×/mois`
  }
}

/** Une durée saisie à la main : des minutes, jamais négatives ni absurdes. */
export function cleanMinutes(raw: string | number): number | null {
  const value = typeof raw === 'number' ? raw : Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(value) || value < 0 || value > 24 * 60) return null
  return Math.floor(value)
}
