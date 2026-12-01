/**
 * Rappels : des échéances qui vivent dans le calendrier, et **nulle part
 * ailleurs**. Ils ne créent pas de carte et n'apparaissent pas sur le tableau
 * — décision du user : le tableau est pour le travail en cours, les rappels
 * sont des rendez-vous avec soi-même.
 *
 * Les occurrences ne sont jamais stockées : elles se déduisent de la règle à
 * l'affichage, pour la fenêtre de dates demandée. Rien à rattraper, rien à
 * désynchroniser.
 */

import { addDays, addMonths, daysBetween, parseDay, today as todayDay } from './dates'
import type { Reminder, Repeat, RecurrenceUnit } from './types'

/** Semaine à la française : lundi d'abord, `value` suit `Date.getDay()`. */
export const WEEKDAYS = [
  { value: 1, short: 'L', label: 'lundi' },
  { value: 2, short: 'M', label: 'mardi' },
  { value: 3, short: 'M', label: 'mercredi' },
  { value: 4, short: 'J', label: 'jeudi' },
  { value: 5, short: 'V', label: 'vendredi' },
  { value: 6, short: 'S', label: 'samedi' },
  { value: 0, short: 'D', label: 'dimanche' },
] as const

const UNIT_LABELS: Record<RecurrenceUnit, [singular: string, plural: string]> = {
  day: ['jour', 'jours'],
  week: ['semaine', 'semaines'],
  month: ['mois', 'mois'],
  year: ['an', 'ans'],
}

/** Formulations figées : « chaque an » ou « chaque semaine » sonneraient faux. */
const EVERY: Record<RecurrenceUnit, string> = {
  day: 'tous les jours',
  week: 'toutes les semaines',
  month: 'tous les mois',
  year: 'tous les ans',
}

export function advance(day: string, interval: number, unit: RecurrenceUnit): string {
  const step = Math.max(1, Math.trunc(interval))
  switch (unit) {
    case 'day':
      return addDays(day, step)
    case 'week':
      return addDays(day, step * 7)
    case 'month':
      return addMonths(day, step)
    case 'year':
      return addMonths(day, step * 12)
  }
}

/** « une seule fois », « tous les jours », « les lundi et jeudi », « tous les 3 mois ». */
export function describeRepeat(repeat: Repeat | null): string {
  if (repeat === null) return 'une seule fois'
  if (repeat.kind === 'weekdays') {
    const names = WEEKDAYS.filter((day) => repeat.days.includes(day.value)).map((day) => day.label)
    if (names.length === 0) return 'aucun jour choisi'
    if (names.length === 7) return 'tous les jours'
    if (names.length === 1) return `tous les ${names[0]}s`
    return `les ${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`
  }
  if (repeat.interval === 1) return EVERY[repeat.unit]
  const [, plural] = UNIT_LABELS[repeat.unit]
  return `${repeat.unit === 'week' ? 'toutes les' : 'tous les'} ${repeat.interval} ${plural}`
}

/**
 * Toutes les occurrences dans `[from, to]`, bornes comprises. Les dates sont
 * comparées comme des chaînes `YYYY-MM-DD`, ce qui est exact et bien plus
 * rapide que de reconstruire des `Date`.
 */
export function occurrencesBetween(reminder: Reminder, from: string, to: string): string[] {
  const natural = naturalOccurrences(reminder, from, to)
  // Les reports : l'occurrence d'origine sort de la série, celle d'arrivée y
  // entre. Le filtre passe APRÈS l'ajout, pour qu'un report de report marche.
  const all = new Set(natural)
  for (const day of reminder.extraOn) {
    if (day >= from && day <= to) all.add(day)
  }
  for (const day of reminder.skipOn) all.delete(day)
  return [...all].sort()
}

/** Les occurrences du rythme seul, sans les reports. */
function naturalOccurrences(reminder: Reminder, from: string, to: string): string[] {
  const out: string[] = []
  if (!reminder.active || from > to) return out
  const start = reminder.startsOn

  if (reminder.repeat === null) {
    if (start >= from && start <= to) out.push(start)
    return out
  }

  if (reminder.repeat.kind === 'weekdays') {
    const days = new Set(reminder.repeat.days)
    if (days.size === 0) return out
    let cursor = from > start ? from : start
    // Garde-fou : au pire une fenêtre d'un an de balayage jour par jour.
    for (let guard = 0; guard < 400 && cursor <= to; guard += 1) {
      if (days.has(parseDay(cursor).getDay())) out.push(cursor)
      cursor = addDays(cursor, 1)
    }
    return out
  }

  let cursor = start
  for (let guard = 0; guard < 2000 && cursor <= to; guard += 1) {
    if (cursor >= from) out.push(cursor)
    cursor = advance(cursor, reminder.repeat.interval, reminder.repeat.unit)
  }
  return out
}

/** Première occurrence à partir de `from` (incluse), ou null s'il n'y en a plus. */
export function nextOccurrence(reminder: Reminder, from = todayDay()): string | null {
  if (!reminder.active) return null
  // La date d'arrivée d'un report compte comme une occurrence à part entière.
  const postponed = reminder.extraOn
    .filter((day) => day >= from && !reminder.skipOn.includes(day))
    .sort()[0]
  const natural = naturalNext(reminder, from)
  if (natural === null) return postponed ?? null
  if (postponed === undefined) return natural
  return postponed < natural ? postponed : natural
}

/** La prochaine occurrence du rythme seul, les reportées passées. */
function naturalNext(reminder: Reminder, from: string): string | null {
  const start = reminder.startsOn
  const skipped = new Set(reminder.skipOn)

  if (reminder.repeat === null) {
    return start >= from && !skipped.has(start) ? start : null
  }

  if (reminder.repeat.kind === 'weekdays') {
    const days = new Set(reminder.repeat.days)
    if (days.size === 0) return null
    let cursor = from > start ? from : start
    for (let guard = 0; guard < 400; guard += 1) {
      if (days.has(parseDay(cursor).getDay()) && !skipped.has(cursor)) return cursor
      cursor = addDays(cursor, 1)
    }
    return null
  }

  let cursor = start
  for (let guard = 0; guard < 2000; guard += 1) {
    if (cursor >= from && !skipped.has(cursor)) return cursor
    cursor = advance(cursor, reminder.repeat.interval, reminder.repeat.unit)
  }
  return null
}

/**
 * Reporte une occurrence à une autre date, sans toucher au rythme.
 *
 * Un rappel unique déménage simplement. Un rappel qui se répète garde sa
 * série : l'échéance du jour en sort, une échéance ponctuelle entre à la
 * date choisie. Les listes sont élaguées comme `doneOn`.
 */
export function postponePatch(
  reminder: Reminder,
  on: string,
  to: string,
  today = todayDay(),
): Partial<Reminder> {
  if (reminder.repeat === null) return { startsOn: to, notifiedOn: null }
  const floor = addDays(today, -400)
  const keep = (days: string[]) => days.filter((day) => day >= floor)
  return {
    skipOn: [...new Set([...keep(reminder.skipOn), on])].sort(),
    extraOn: [...new Set([...keep(reminder.extraOn).filter((day) => day !== on), to])].sort(),
    notifiedOn: null,
  }
}

export function isValidated(reminder: Reminder, on: string): boolean {
  return reminder.doneOn.includes(on)
}

/**
 * Fenêtre de rattrapage, en jours : au-delà, une échéance oubliée n'attend
 * plus de validation.
 */
export const PENDING_LOOKBACK = 60

/**
 * Archivé = rappel UNIQUE dont l'affaire est close : son échéance est validée
 * (même en avance), ou passée depuis si longtemps qu'elle n'attend plus rien.
 * Déduit, jamais stocké — lui redonner une date le fait revenir tout seul.
 * Un rappel récurrent ne s'archive pas : il se met en pause ou se supprime.
 *
 * Un rappel unique échu mais PAS validé n'est pas archivé : il reste dans sa
 * liste, en rouge, jusqu'à ce qu'on s'en occupe.
 */
export function isArchived(reminder: Reminder, today = todayDay()): boolean {
  if (reminder.repeat !== null) return false
  if (isValidated(reminder, reminder.startsOn)) return true
  return reminder.startsOn < addDays(today, -PENDING_LOOKBACK)
}

export type Pending = {
  reminder: Reminder
  /** Jour de l'échéance concernée. */
  on: string
}

/**
 * Occurrences échues — **celle du jour comprise** — qui attendent une
 * validation, de la plus ancienne à la plus récente.
 *
 * Chaque occurrence est indépendante : ne pas valider celle de lundi
 * n'empêche pas celle de mardi d'arriver, et les deux restent dans la liste
 * jusqu'à ce qu'on les valide une par une.
 */
export function pendingOccurrences(
  reminders: Reminder[],
  today = todayDay(),
  lookback = PENDING_LOOKBACK,
): Pending[] {
  const from = addDays(today, -lookback)
  const out: Pending[] = []
  for (const reminder of reminders) {
    if (!reminder.active) continue
    for (const on of occurrencesBetween(reminder, from, today)) {
      if (isValidated(reminder, on)) continue
      out.push({ reminder, on })
    }
  }
  return out.sort(
    (a, b) => a.on.localeCompare(b.on) || a.reminder.at.localeCompare(b.reminder.at),
  )
}

export type LeadNotice = {
  reminder: Reminder
  /** Échéance annoncée (dans `leadDays` jours). */
  on: string
}

/** Pré-avis à afficher un jour donné : information, rien à valider. */
export function leadNoticesOn(reminders: Reminder[], day: string): LeadNotice[] {
  const out: LeadNotice[] = []
  for (const reminder of reminders) {
    if (!reminder.active || reminder.leadDays <= 0) continue
    const target = addDays(day, reminder.leadDays)
    if (occurrencesBetween(reminder, target, target).length > 0 && !isValidated(reminder, target)) {
      out.push({ reminder, on: target })
    }
  }
  return out.sort((a, b) => a.reminder.at.localeCompare(b.reminder.at))
}

export function formatWhen(day: string, at: string, today = todayDay()): string {
  const diff = daysBetween(today, day)
  if (diff === 0) return `aujourd'hui à ${at}`
  if (diff === 1) return `demain à ${at}`
  if (diff === -1) return `hier à ${at}`
  return `${new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(parseDay(day))} à ${at}`
}
