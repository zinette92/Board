import { Fragment, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'

import { DatePicker } from '../../components/DatePicker'
import { PrioritySegments } from '../next/PriorityPicker'
import { RichText } from '../../components/RichText'
import {
  Button,
  ConfirmButton,
  IconButton,
  InlineEdit,
  Modal,
  NumberField,
  Pill,
  ProgressBar,
  Select,
  TextInput,
  cx,
} from '../../components/ui'
import {
  addDays,
  dueTone,
  formatDue,
  formatFullDay,
  formatInstant,
  parseDay,
  today,
} from '../../lib/dates'
import { formatAmount, formatWithUnit } from '../../lib/goals'
import { newId, nowIso } from '../../lib/id'
import { periodShort } from '../../lib/periods'
import { LIST_WAITING } from '../../lib/lists'
import { describeSchedule, makeSchedule } from '../../lib/models'
import { AutomationFields } from '../automations/AutomationsView'
import { RAIL_OPEN_EVENT, setPlanPayload } from '../calendar/DayRail'
import { byPosition } from '../../lib/ordering'
import { chipStyle, listTintStyle } from '../../lib/palette'
import { MAX_ATTACHMENT_BYTES, useStore } from '../../lib/state'
import { GOAL_PERIODS, GOAL_PERIOD_LABELS } from '../../lib/types'
import type {
  Attachment,
  Card,
  ChecklistItem,
  CardSchedule,
  Goal,
  GoalPeriod,
  ID,
  WorkPage,
} from '../../lib/types'

const dueDayFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

/** Nuances des pastilles d'échéance d'étape, alignées sur celles des cartes. */
const ITEM_DUE_TONES = {
  overdue: 'border-danger/40 bg-danger/10 text-danger',
  today: 'border-warn/40 bg-warn/10 text-warn',
  soon: 'border-line bg-surface-2 text-ink',
  later: 'border-line bg-surface-2 text-muted',
} as const

function formatBytes(size: number): string {
  if (size < 1024) return `${size} o`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} Ko`
  return `${(size / 1024 / 1024).toFixed(1)} Mo`
}

/**
 * Combien de fiches sont ouvertes EN FENÊTRE, à cet instant.
 *
 * La fiche du bureau (ONGOING) reste montée derrière la fenêtre qu'on ouvre
 * par-dessus elle : deux fiches vivantes, et deux écouteurs de clavier sur le
 * document. « - » ajoutait donc une checklist aux deux cartes à la fois (bug
 * user). Un compteur de module plutôt qu'un état : il se lit à la frappe,
 * sans faire rendre qui que ce soit.
 */
let windowedDetails = 0

/** Une fiche est-elle ouverte en fenêtre ? Les raccourcis du tableau s'y plient. */
export function cardWindowOpen(): boolean {
  return windowedDetails > 0
}

export function CardDetail({
  cardId,
  onClose,
  inline = false,
  narrow = false,
}: {
  cardId: ID
  onClose: () => void
  /**
   * Posée à même la colonne du milieu et non en fenêtre : même fiche, sans le
   * voile ni le cadre ([[features/board/ListColumn.tsx]], mode `focus`). Le
   * travail en cours se lit sans rien ouvrir.
   */
  inline?: boolean
  /**
   * Posée dans une colonne étroite — le tiroir de droite de la nouvelle
   * interface ([[features/next/CardDrawer.tsx]]). La fiche garde tout, mais
   * renonce au plan de travail côte à côte : 480 px ne font pas deux colonnes.
   */
  narrow?: boolean
}) {
  const store = useStore()
  const card = store.cards.find((item) => item.id === cardId)

  // La carte peut disparaître sous nos pieds (suppression) : on referme proprement.
  useEffect(() => {
    if (!card) onClose()
  }, [card, onClose])

  if (!card) return null
  return (
    <CardDetailBody card={card} onClose={onClose} inline={inline} narrow={narrow} key={card.id} />
  )
}

/**
 * Fiche carte sur le modèle de Trello : les sections vides n'existent pas —
 * on les fait naître par la rangée de boutons sous le titre. Pas de zone de
 * commentaires, pas de pied de fenêtre : les actions vivent dans le menu ⋯.
 */
function CardDetailBody({
  card,
  onClose,
  inline,
  narrow,
}: {
  card: Card
  onClose: () => void
  inline: boolean
  narrow: boolean
}) {
  const store = useStore()
  /**
   * Carte ET plan de travail à l'écran, côte à côte.
   *
   * C'est la fiche posée dans la colonne qui le permet : elle a la largeur
   * d'un bureau, et on ne découpe pas un chantier sans voir la tâche qu'il
   * découpe. En fenêtre la place manque — c'est alors l'un OU l'autre, par la
   * barre du bas.
   */
  // La largeur d'un bureau, oui ; celle d'un tiroir, non.
  const split = inline && !narrow
  const goal = card.goalId ? store.goals.find((item) => item.id === card.goalId) : undefined
  const boardLists = store.lists
    .filter((item) => item.boardId === card.boardId && item.archivedAt === null)
    .sort(byPosition)
  const list = boardLists.find((item) => item.id === card.listId)
  /** Noms des étiquettes : ils désignent l'agenda d'arrivée d'un dépôt. */
  const labelNames = store.labels
    .filter((label) => card.labelIds.includes(label.id))
    .map((label) => label.name)

  const [title, setTitle] = useState(card.title)
  const [description, setDescription] = useState(card.description)
  const [editingDescription, setEditingDescription] = useState(false)
  const [pages, setPages] = useState<WorkPage[]>(card.workPages)
  /** Page affichée ; null quand le carnet est encore vide. */
  const [activePage, setActivePage] = useState<ID | null>(card.workPages[0]?.id ?? null)
  const [waitingReason, setWaitingReason] = useState(card.waitingReason)
  /** Vient de passer la carte en attente : le champ « pourquoi » prend la main. */
  const [askReason, setAskReason] = useState(false)
  const waitingInput = useRef<HTMLInputElement>(null)
  /**
   * Sur le bureau d'ONGOING, la mise en attente se prépare AVANT d'avoir lieu.
   * Mise en attente aussitôt, la carte partait dans WAITING, quittait le
   * bureau, et la fiche qui portait le champ « en attente de quoi ? »
   * disparaissait avec elle (bug user). On écrit d'abord la raison et la
   * relance ; la carte ne part qu'à la validation. La modale, elle, reste
   * ouverte quoi qu'il arrive : elle garde l'ancien enchaînement.
   */
  const [holding, setHolding] = useState(false)
  const [holdUntil, setHoldUntil] = useState<string | null>(null)
  const [holdTime, setHoldTime] = useState<string | null>(null)
  /**
   * Étape en cours de mise en attente : son brouillon (raison, relance)
   * s'ouvre juste sous elle, une étape à la fois. Rien ne part avant la
   * validation — même leçon que pour la carte sur le bureau.
   */
  const [stepHold, setStepHold] = useState<{
    checklistId: ID
    itemId: ID
    reason: string
    until: string | null
    time: string | null
  } | null>(null)
  /**
   * Le plan de travail n'est pas une section de plus : il REMPLACE la carte.
   * Soit l'un, soit l'autre, jamais les deux à l'écran (demande user).
   */
  const [planMode, setPlanMode] = useState(false)
  /** Panneau « 🔗 Tâches » ouvert : on choisit ce que la page détaille. */
  const [linking, setLinking] = useState(false)
  /**
   * Les actions d'une page du carnet sont au clic droit sur son onglet, et non
   * sur une ligne de boutons sous la barre : cette ligne répétait le titre de
   * l'onglet juste au-dessus et volait de la largeur à l'éditeur (demande
   * user).
   */
  const [pageMenu, setPageMenu] = useState<{ pageId: ID; x: number; y: number } | null>(null)
  /** Onglet dont le titre se saisit : son champ remplace l'onglet sur place. */
  const [renaming, setRenaming] = useState<ID | null>(null)
  const planModeRef = useRef(planMode)
  planModeRef.current = planMode
  /** Champs de saisie d'étape ouverts, par checklist. */
  const [addingItem, setAddingItem] = useState<Record<ID, boolean>>({})
  /**
   * Glisser-déposer des étapes de checklist (natif). Toute la ligne se
   * saisit ; le départ est refusé depuis les zones interactives (case,
   * texte éditable, boutons) pour ne pas casser leur usage.
   */
  const [draggingItem, setDraggingItem] = useState<{ checklistId: ID; itemId: ID } | null>(null)
  /**
   * Checklist entière en cours de déplacement. Elle partage l'aperçu des
   * étapes (`dragPreview`) : dans les deux cas c'est la même liste de
   * checklists qui est réarrangée, et un seul dépôt l'enregistre.
   */
  const [draggingChecklist, setDraggingChecklist] = useState<ID | null>(null)
  /**
   * Aperçu RÉEL pendant le glissement : les checklists réordonnées en direct,
   * l'étape déjà à sa place d'arrivée. Rien n'est écrit tant qu'on n'a pas
   * déposé — `null` = afficher l'ordre enregistré.
   */
  const [dragPreview, setDragPreview] = useState<Card['checklists'] | null>(null)

  /** Signature d'ordre, pour ne rien réécrire quand rien ne change. */
  const orderKey = (lists: Card['checklists']) =>
    lists.map((list) => `${list.id}:${list.items.map((item) => item.id).join(',')}`).join('|')

  /**
   * Survol pendant un glissement : l'étape se replace dans l'ordre AFFICHÉ.
   *
   * Deux règles rendent l'aperçu stable, là où un recalcul naïf faisait
   * osciller la liste : on travaille sur l'ordre courant (et non sur l'ordre
   * enregistré, qui rejoue le même déplacement en boucle), et l'insertion est
   * décidée par la MOITIÉ de la ligne survolée — tant que le curseur ne
   * franchit pas ce milieu, l'ordre produit est identique et aucun rendu n'a
   * lieu.
   */
  const hoverMove = (checklistId: ID, overId: ID | null, after: boolean) => {
    if (!card || !draggingItem) return
    const lists = dragPreview ?? card.checklists
    const next = lists.map((list) => ({ ...list, items: [...list.items] }))
    const from = next.find((list) => list.items.some((item) => item.id === draggingItem.itemId))
    const dest = next.find((list) => list.id === checklistId)
    if (!from || !dest) return
    const [moved] = from.items.splice(
      from.items.findIndex((item) => item.id === draggingItem.itemId),
      1,
    )
    const over = overId === null ? -1 : dest.items.findIndex((item) => item.id === overId)
    dest.items.splice(over === -1 ? dest.items.length : over + (after ? 1 : 0), 0, moved)
    if (orderKey(next) !== orderKey(lists)) setDragPreview(next)
  }

  /**
   * La checklist où se trouve l'étape saisie, à l'instant T de l'aperçu — et
   * non celle d'où elle est partie. C'est elle qu'il ne faut PAS traiter comme
   * une cible d'accueil : sans quoi le moindre passage dans un interstice
   * renverrait l'étape en bas de sa propre liste.
   */
  const homeOfDragged = draggingItem
    ? (dragPreview ?? card?.checklists ?? []).find((list) =>
        list.items.some((item) => item.id === draggingItem.itemId),
      )
    : undefined

  /**
   * Survol pendant le glissement d'une CHECKLIST : elle se replace dans
   * l'ordre affiché, moitié haute avant, moitié basse après — même règle que
   * pour une étape.
   */
  const hoverChecklist = (overId: ID, after: boolean) => {
    if (!card || !draggingChecklist || draggingChecklist === overId) return
    const lists = dragPreview ?? card.checklists
    const moved = lists.find((list) => list.id === draggingChecklist)
    if (!moved) return
    const next = lists.filter((list) => list.id !== draggingChecklist)
    const over = next.findIndex((list) => list.id === overId)
    next.splice(over === -1 ? next.length : over + (after ? 1 : 0), 0, moved)
    if (orderKey(next) !== orderKey(lists)) setDragPreview(next)
  }

  /** Dépôt : l'aperçu à l'écran devient l'ordre enregistré. */
  const commitDrag = () => {
    const preview = dragPreview
    setDraggingItem(null)
    setDraggingChecklist(null)
    setDragPreview(null)
    if (card && preview) void store.updateCard(card.id, { checklists: preview })
  }
  const [labelPickerOpen, setLabelPickerOpen] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  /** Image jointe affichée en grand par-dessus la fiche. */
  const [preview, setPreview] = useState<Attachment | null>(null)
  const previewRef = useRef(preview)
  previewRef.current = preview
  /** Sections ouvertes à la main alors qu'elles sont encore vides. */
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const fileInput = useRef<HTMLInputElement>(null)

  // Dépendre de la seule fonction — stable — et non de `store`, dont l'identité
  // change à chaque mutation : sinon les pièces jointes seraient relues (et
  // leurs URL d'objet recréées) au moindre changement de titre.
  const { readAttachments } = store
  useEffect(() => {
    let cancelled = false
    void readAttachments(card.id).then((rows) => {
      if (!cancelled) setAttachments(rows ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [readAttachments, card.id, card.attachmentCount])

  const done = card.doneAt !== null
  /** Carte d'une liste marquée « modèles » : elle gagne duplication et envoi. */
  const isModel = list?.isTemplate === true

  // Une section existe si elle a du contenu, ou si on vient de l'ajouter.
  const show = {
    labels: card.labelIds.length > 0 || opened.labels === true,
    goal: card.goalId !== null || opened.goal === true,
    due: card.dueOn !== null || opened.due === true,
    files: attachments.length > 0 || card.attachmentCount > 0,
  }
  const openSection = (key: string) => setOpened((prev) => ({ ...prev, [key]: true }))
  /** La page du carnet actuellement ouverte, s'il y en a une. */
  const current = pages.find((page) => page.id === activePage)
  /** La page visée par le menu du clic droit — pas forcément l'ouverte. */
  const menuPage = pageMenu ? pages.find((page) => page.id === pageMenu.pageId) : undefined

  const addChecklist = async () => {
    const created = await store.addChecklist(card.id)
    if (created) setAddingItem((prev) => ({ ...prev, [created.id]: true }))
  }

  /**
   * Raccourci « - » : une checklist de plus sans lever les mains du clavier.
   * Le champ d'ajout d'étape s'ouvre dans la foulée (il porte `autoFocus`),
   * donc la frappe enchaîne directement sur le premier élément.
   * La ref évite de réabonner l'écouteur à chaque rendu.
   */
  const addChecklistRef = useRef(addChecklist)
  addChecklistRef.current = addChecklist

  // Cette fiche-ci est ouverte en fenêtre : elle est seule à répondre au
  // clavier tant qu'elle est là. Voir `windowedDetails`.
  useEffect(() => {
    if (inline) return
    windowedDetails += 1
    return () => {
      windowedDetails -= 1
    }
  }, [inline])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '-' || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.repeat || previewRef.current || planModeRef.current) return
      // La fiche du bureau se tait sous une fenêtre ouverte par-dessus elle :
      // sans cela, « - » ajoutait une checklist aux DEUX cartes (bug user).
      if (inline && windowedDetails > 0) return
      // Jamais pendant une saisie : le raccourci mangerait le tiret tapé.
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      event.preventDefault()
      void addChecklistRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [inline])

  const saveTitle = () => {
    const next = title.trim()
    if (next && next !== card.title) void store.updateCard(card.id, { title: next })
    else setTitle(card.title)
  }

  const saveDescription = () => {
    if (description !== card.description) void store.updateCard(card.id, { description })
    setEditingDescription(false)
  }

  /**
   * Le carnet s'enregistre en quittant le plan. On compare les titres et les
   * contenus, jamais les dates : sinon la seule ouverture d'une page
   * déclencherait une écriture. `card.workPages` n'est à jour qu'après
   * l'aller-retour en base, trop tard pour savoir s'il reste à écrire — d'où
   * cette signature tenue à part.
   */
  const pagesKey = (list: WorkPage[]) =>
    JSON.stringify(list.map((page) => [page.id, page.title, page.content]))
  const savedPages = useRef(pagesKey(card.workPages))
  const pagesRef = useRef({ pages, cardId: card.id, store })
  pagesRef.current = { pages, cardId: card.id, store }

  const saveWorkPages = () => {
    const { pages: draft, cardId, store: db } = pagesRef.current
    const key = pagesKey(draft)
    if (key === savedPages.current) return
    savedPages.current = key
    void db.updateCard(cardId, { workPages: draft })
  }

  /** Une page change : son horodatage suit, c'est lui qu'on affiche dessous. */
  const touchPage = (id: ID, patch: Partial<WorkPage>) =>
    setPages((list) =>
      list.map((page) => (page.id === id ? { ...page, ...patch, updatedAt: nowIso() } : page)),
    )

  const addPage = (title: string) => {
    const page: WorkPage = { id: newId(), title, content: '', updatedAt: nowIso() }
    setPages((list) => [...list, page])
    setActivePage(page.id)
  }

  const removePage = (id: ID) => {
    const reste = pages.filter((page) => page.id !== id)
    setPages(reste)
    if (activePage === id) setActivePage(reste[0]?.id ?? null)
  }

  const confirmStepHold = async () => {
    if (!stepHold) return
    const { checklistId, itemId, reason, until, time } = stepHold
    setStepHold(null)
    await store.holdChecklistItem(card.id, checklistId, itemId, { reason, until, time })
  }

  const cancelHold = () => {
    setHolding(false)
    setHoldUntil(null)
    setHoldTime(null)
    setWaitingReason(card.waitingReason)
  }

  const confirmHold = async () => {
    setHolding(false)
    // La relance d'abord : `setCardWaiting` garde celle qu'il trouve en base.
    if (holdUntil !== card.waitingUntil || holdTime !== card.waitingTime) {
      await store.updateCard(card.id, { waitingUntil: holdUntil, waitingTime: holdTime })
    }
    await store.setCardWaiting(card.id, true, waitingReason)
  }

  const saveWaitingReason = () => {
    const next = waitingReason.trim()
    if (next !== card.waitingReason) void store.updateCard(card.id, { waitingReason: next })
  }

  // Retirer l'attente efface la raison en base : le brouillon doit suivre,
  // sinon l'ancien motif reviendrait à la prochaine mise en attente.
  useEffect(() => setWaitingReason(card.waitingReason), [card.waitingReason])

  // Mettre une carte en attente, c'est presque toujours vouloir dire pourquoi.
  useEffect(() => {
    if (!askReason || !card.waiting) return
    waitingInput.current?.focus()
    setAskReason(false)
  }, [askReason, card.waiting])

  /** Les checklists avec une étape re-liée (ou dé-liée) à une page. */
  const withLink = (checklistId: ID, itemId: ID, pageId: ID | null) =>
    card.checklists.map((list) =>
      list.id === checklistId
        ? {
            ...list,
            items: list.items.map((entry) =>
              entry.id === itemId ? { ...entry, pageId } : entry,
            ),
          }
        : list,
    )

  /**
   * L'icône d'une étape : elle ouvre sa page, et la crée au premier clic.
   *
   * La page ET le lien partent dans la même écriture — une page encore dans le
   * brouillon local laisserait l'étape pointer vers le vide si la fiche se
   * fermait entre-temps.
   */
  const openItemPage = async (checklistId: ID, item: ChecklistItem) => {
    const existing = item.pageId ? pages.find((page) => page.id === item.pageId) : undefined
    if (existing) {
      setActivePage(existing.id)
      setPlanMode(true)
      return
    }
    const page: WorkPage = {
      id: newId(),
      title: item.text.trim() || 'Sans titre',
      content: '',
      updatedAt: nowIso(),
    }
    const nextPages = [...pages, page]
    setPages(nextPages)
    savedPages.current = pagesKey(nextPages)
    setActivePage(page.id)
    setPlanMode(true)
    await store.updateCard(card.id, {
      workPages: nextPages,
      checklists: withLink(checklistId, item.id, page.id),
    })
  }

  /** Toutes les étapes de la carte, à plat — le panneau de rattachement les liste. */
  const allItems = card.checklists.flatMap((list) =>
    list.items.map((item) => ({ checklistId: list.id, checklistTitle: list.title, item })),
  )

  /** Quitter le plan l'enregistre : ni bouton à cliquer, ni perte possible. */
  const leavePlan = () => {
    saveWorkPages()
    setPlanMode(false)
  }

  /** Entrer dans le plan : un carnet vide s'ouvre sur une première page. */
  const enterPlan = () => {
    if (pages.length === 0) addPage('Plan')
    setPlanMode(true)
  }

  // Un Échap démonte la fiche sans déclencher de `blur` : sans cet
  // enregistrement au démontage, le texte en cours serait perdu.
  const saveRef = useRef(saveWorkPages)
  saveRef.current = saveWorkPages
  useEffect(() => () => saveRef.current(), [])

  /*
   * En fenêtre, le carnet s'enregistre en quittant le plan. Dans la colonne,
   * il n'y a plus de « quitter » : la fiche reste ouverte tant qu'on ne change
   * pas d'onglet, et un rechargement emporterait tout ce qui a été écrit. On
   * enregistre donc peu après la dernière frappe.
   */
  useEffect(() => {
    if (!split) return
    const timer = setTimeout(() => saveRef.current(), 1500)
    return () => clearTimeout(timer)
  }, [pages, split])

  /** Champs d'ajout, par checklist. Non contrôlés : voir `submitItemForm`. */
  const itemInputs = useRef<Record<ID, HTMLInputElement | null>>({})

  /**
   * L'enchaînement de saisie repose sur un `<form>` natif et un champ NON
   * contrôlé : Entrée comme le bouton « Ajouter » passent par ici, où l'on
   * vide et re-focalise le champ de façon SYNCHRONE — puis une seconde fois
   * une fois l'écriture faite, car le re-rendu qui suit peut déplacer le focus.
   */
  const submitItemForm = async (checklistId: ID) => {
    const input = itemInputs.current[checklistId]
    if (!input) return
    const text = input.value.trim()
    input.value = ''
    input.focus()
    if (!text) return
    // Une liste entrée d'un bloc donne une étape par élément : le champ a pu
    // recevoir le collé aplati, sans que l'événement de collage soit passé.
    const parts = splitPastedItems(text)
    if (parts.length > 1) await store.addChecklistItems(card.id, checklistId, parts)
    else await store.addChecklistItem(card.id, checklistId, text)
    itemInputs.current[checklistId]?.focus()
  }

  const addFiles = async (files: FileList | File[] | null) => {
    if (!files) return
    for (const file of Array.from(files)) {
      await store.addAttachment(card.id, file)
    }
    if (fileInput.current) fileInput.current.value = ''
  }

  /**
   * Ctrl + V : une image du presse-papier se range en pièce jointe, où que
   * soit le curseur dans la fiche. La ref évite de réabonner l'écouteur à
   * chaque rendu.
   */
  const addFilesRef = useRef(addFiles)
  addFilesRef.current = addFiles
  /**
   * Le cadre de la fiche posée dans la colonne.
   *
   * En fenêtre, la fiche est SEULE à l'écran : écouter le collage sur tout le
   * document ne prend que le sien. Au milieu du tableau elle est là en
   * permanence — le même écouteur happerait alors l'image collée n'importe
   * où dans l'application. On l'attache donc au cadre : il ne reçoit le
   * collage que si le curseur travaille dedans.
   */
  const frame = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      // Déjà traité par l'éditeur d'une page ou de la description : l'image y
      // est entrée, elle n'a rien à faire en plus dans les pièces jointes.
      if (event.defaultPrevented) return
      const images = Array.from(event.clipboardData?.files ?? []).filter((file) =>
        file.type.startsWith('image/'),
      )
      // Un collage de texte reste un collage de texte : on ne touche à rien.
      if (images.length === 0) return
      // Sinon l'éditeur de description recevrait l'image une seconde fois.
      event.preventDefault()
      void addFilesRef.current(images.map(stamped))
    }
    const host: Document | HTMLElement = inline ? (frame.current ?? document) : document
    host.addEventListener('paste', onPaste as EventListener)
    return () => host.removeEventListener('paste', onPaste as EventListener)
  }, [inline])

  const chipTint = list?.color
    ? listTintStyle(list.color, false)
    : { backgroundColor: 'var(--surface-2)' }

  /* L'en-tête : liste, actions, titre. Sorti du `title=` de la fenêtre pour
     servir aux deux présentations — en fenêtre, et à même la colonne. */
  const header = (
        <div className="flex flex-col gap-2.5 pt-0.5">
          <div className="flex flex-wrap items-center gap-2 pr-1">
            {/* La liste, en pastille dépliable comme « IN PROGRESS ▼ » chez Trello. */}
            <select
              value={card.listId}
              onChange={(event) =>
                void store.moveCard(card.id, event.target.value, Number.MAX_SAFE_INTEGER)
              }
              className="h-7 cursor-pointer rounded-md border-0 pr-1 pl-2 text-xs font-semibold focus:outline-2 focus:outline-accent"
              style={chipTint}
              aria-label="Liste de la carte"
            >
              {boardLists.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {/* Mise en attente : trop fréquente pour vivre dans le menu ⋯. */}
            <button
              type="button"
              aria-pressed={card.waiting || holding}
              aria-label={card.waiting ? "Retirer de l'attente" : 'Mettre en attente'}
              title={
                card.waiting
                  ? "Retirer de l'attente"
                  : inline
                    ? `Mettre en attente — dis pourquoi, puis la carte part en tête de ${LIST_WAITING}`
                    : `Mettre en attente — la carte part en tête de ${LIST_WAITING}`
              }
              onClick={() => {
                if (inline && !card.waiting) {
                  if (holding) cancelHold()
                  else setHolding(true)
                  return
                }
                const next = !card.waiting
                void store.setCardWaiting(card.id, next, card.waitingReason)
                setAskReason(next)
              }}
              className={cx(
                'inline-flex h-7 items-center justify-center rounded-md border px-1.5 text-xs transition-colors',
                card.waiting || holding
                  ? 'border-warn/60 bg-warn/15'
                  : 'border-line opacity-70 hover:border-accent hover:opacity-100',
              )}
            >
              ⏳
            </button>
            {/* Planifier et Agenda n'existent que là où le rail d'agenda vit :
                le tiroir de la nouvelle interface n'en a pas, les deux boutons
                n'y mèneraient nulle part. */}
            {narrow ? null : (
              <>
              {/* Poignee de planification : se glisse dans le rail d'agenda. */}
              <span
                draggable
                onDragStart={(event) =>
                  setPlanPayload(event.dataTransfer, { title: card.title, labels: labelNames })
                }
                title="Glisser vers l'agenda du jour pour donner une heure à cette carte"
                className="inline-flex h-7 cursor-grab items-center gap-1 rounded-md border border-line px-1.5 text-xs text-muted transition-colors select-none hover:border-accent hover:text-ink active:cursor-grabbing"
              >
                ⠿ Planifier
              </span>
              {/* Le rail s'ouvre depuis la fiche : il se pose par-dessus son
                  voile, donc la poignée ci-contre a toujours où atterrir. */}
              <button
                type="button"
                title="Ouvrir l'agenda du jour, par-dessus la fiche"
                aria-label="Ouvrir l'agenda du jour"
                onClick={() => globalThis.dispatchEvent(new Event(RAIL_OPEN_EVENT))}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-line px-1.5 text-xs text-muted transition-colors hover:border-accent hover:text-ink"
              >
                🗓 Agenda
              </button>
              </>
            )}
            {card.archivedAt !== null ? <Pill tone="warn">archivée</Pill> : null}
            {done && card.doneAt ? (
              <span className="text-xs font-normal text-muted">
                terminée le {formatInstant(card.doneAt)}
              </span>
            ) : null}

            {/* Menu ⋯ : l'archivage et la suppression, comme chez Trello. */}
            <div className="relative ml-auto">
              <IconButton label="Actions de la carte" onClick={() => setActionsOpen((v) => !v)}>
                ⋯
              </IconButton>
              {actionsOpen ? (
                <>
                  <div className="fixed inset-0 z-10" onMouseDown={() => setActionsOpen(false)} />
                  <div className="absolute top-8 right-0 z-20 flex w-52 flex-col gap-1 rounded-xl border border-line bg-surface p-2 shadow-xl">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="justify-start"
                      onClick={() => {
                        setActionsOpen(false)
                        void store.duplicateCard(card.id)
                      }}
                    >
                      ⧉ Dupliquer
                    </Button>
                    {isModel ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="justify-start"
                        onClick={() => {
                          setActionsOpen(false)
                          openSection('schedule')
                        }}
                      >
                        🗓 Programmer l'envoi…
                      </Button>
                    ) : null}
                    {card.archivedAt !== null ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="justify-start"
                        onClick={() => {
                          setActionsOpen(false)
                          void store.updateCard(card.id, { archivedAt: null })
                        }}
                      >
                        ↩ Désarchiver
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="justify-start"
                        onClick={() => {
                          setActionsOpen(false)
                          onClose()
                          void store.archiveCard(card.id)
                        }}
                      >
                        🗃 Archiver
                      </Button>
                    )}
                    <ConfirmButton
                      className="justify-start"
                      confirmLabel="Supprimer pour de bon"
                      onConfirm={() => {
                        setActionsOpen(false)
                        onClose()
                        void store.deleteCard(card.id)
                      }}
                    >
                      🗑 Supprimer
                    </ConfirmButton>
                  </div>
                </>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Le rond « terminée », comme sur Trello — indépendant de la liste. */}
            <button
              type="button"
              aria-label={done ? 'Remettre à faire' : 'Marquer terminée'}
              title={done ? 'Remettre à faire' : 'Marquer terminée'}
              onClick={() => void store.setCardDone(card.id, !done)}
              className={cx(
                'grid size-5 shrink-0 place-items-center rounded-full border text-[10px] leading-none transition-colors',
                done
                  ? 'border-ok bg-ok text-white'
                  : 'border-line text-transparent hover:border-ok hover:text-ok',
              )}
            >
              ✓
            </button>
            <TextInput
              value={title}
              className={cx(
                'flex-1 border-transparent bg-transparent px-1 text-xl font-semibold hover:border-line focus:bg-surface',
                done && 'text-muted line-through',
              )}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={saveTitle}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
            />
          </div>
        </div>
  )

  const body = (
      <div
        className={cx(
          'pb-1',
          // Deux colonnes seulement là où elles tiennent. Sous 1280 px on
          // reste en pile : la barre du bas y est `sticky`, et une grille lui
          // volerait le bloc englobant dont elle a besoin pour coller.
          //
          // 60 / 40 (demande user) : le plan garde toujours sa part, quelle
          // que soit la largeur réelle du bureau. Une colonne de carte figée
          // en rem affamait le plan dès que l'écran manquait — sa barre
          // d'outils se repliait sur trois rangs pour une zone d'écriture
          // large comme un doigt.
          split
            ? 'flex flex-col gap-6 xl:grid xl:items-start xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]'
            : 'flex flex-col gap-6',
        )}
      >
        {planMode || split ? (
          <div
            className={cx(
              'flex flex-col gap-2',
              // Le plan à droite de la carte, et non avant elle : il la
              // détaille, il ne la précède pas.
              split && 'order-2 xl:border-l xl:border-line xl:pl-6',
              // Sous 1280 px, le bureau n'a pas la place de deux colonnes :
              // on retombe sur la bascule d'avant, carte OU plan.
              split && !planMode && 'hidden xl:flex',
            )}
          >
            {split ? (
              <span className="text-xs font-semibold tracking-wide text-muted uppercase">
                Plan de travail
              </span>
            ) : null}
            {/* Les pages du carnet : un gros chantier se découpe. */}
            <div className="flex flex-wrap items-center gap-1">
              {pages.map((page) =>
                renaming === page.id ? (
                  <input
                    key={page.id}
                    autoFocus
                    defaultValue={page.title}
                    placeholder="Titre de la page"
                    onBlur={(event) => {
                      const title = event.currentTarget.value.trim()
                      if (title && title !== page.title) touchPage(page.id, { title })
                      setRenaming(null)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur()
                      if (event.key === 'Escape') {
                        // Échap annule la saisie — et ne referme pas la fiche.
                        event.stopPropagation()
                        event.currentTarget.value = page.title
                        event.currentTarget.blur()
                      }
                    }}
                    className="h-7 w-44 rounded-md border border-accent bg-surface px-2 text-xs font-medium text-ink focus:outline-none"
                  />
                ) : (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() => setActivePage(page.id)}
                    // Clic droit : renommer, rattacher des étapes, supprimer.
                    onContextMenu={(event) => {
                      event.preventDefault()
                      setActivePage(page.id)
                      setPageMenu({ pageId: page.id, x: event.clientX, y: event.clientY })
                    }}
                    title={`${page.title.trim() || 'Sans titre'} — clic droit : renommer, étapes, supprimer`}
                    className={cx(
                      'h-7 max-w-44 truncate rounded-md border px-2 text-xs font-medium transition-colors',
                      page.id === activePage
                        ? 'border-accent bg-accent/10 text-ink'
                        : 'border-line text-muted hover:border-accent/60 hover:text-ink',
                    )}
                  >
                    {page.title.trim() || 'Sans titre'}
                  </button>
                ),
              )}
              <Button size="sm" variant="ghost" onClick={() => addPage(`Page ${pages.length + 1}`)}>
                + Page
              </Button>
            </div>

            {pageMenu && menuPage ? (
              <PageMenu
                page={menuPage}
                linked={allItems.filter((entry) => entry.item.pageId === menuPage.id).length}
                x={pageMenu.x}
                y={pageMenu.y}
                onClose={() => setPageMenu(null)}
                onRename={() => {
                  setPageMenu(null)
                  setRenaming(menuPage.id)
                }}
                onLink={() => {
                  setPageMenu(null)
                  setLinking(true)
                }}
                onDelete={() => {
                  setPageMenu(null)
                  removePage(menuPage.id)
                }}
              />
            ) : null}

            {split && pages.length === 0 ? (
              <p className="py-2 text-xs leading-snug text-muted">
                Rien d'écrit pour l'instant. « + Page » ouvre le carnet : c'est là que se
                découpe le chantier, à côté de la tâche.
              </p>
            ) : null}

            {current ? (
              <>
                {/*
                 * Rattacher des étapes à la page. Une étape n'appartient qu'à
                 * une page : cocher ici la reprend à celle qui la détenait,
                 * et la ligne le dit avant qu'on clique.
                 *
                 * Ouvert par le clic droit sur l'onglet, le panneau porte son
                 * propre « ✕ » : plus aucun bouton au-dessus ne le referme.
                 */}
                {linking ? (
                  <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface-2/50 p-2">
                    <div className="mb-1 flex items-center justify-between gap-2 px-1">
                      <span className="min-w-0 truncate text-[11px] font-semibold text-muted">
                        Étapes rattachées à « {current.title.trim() || 'Sans titre'} »
                      </span>
                      <IconButton label="Fermer" onClick={() => setLinking(false)}>
                        ✕
                      </IconButton>
                    </div>
                    {allItems.length === 0 ? (
                      <span className="px-1 text-xs text-muted">
                        Cette carte n'a pas encore d'étape de checklist.
                      </span>
                    ) : (
                      allItems.map(({ checklistId, checklistTitle, item }) => {
                        const here = item.pageId === current.id
                        const ailleurs =
                          item.pageId && !here
                            ? pages.find((page) => page.id === item.pageId)
                            : undefined
                        return (
                          <label
                            key={item.id}
                            className="flex items-center gap-2 rounded-md px-1 py-0.5 text-xs hover:bg-surface-2"
                          >
                            <input
                              type="checkbox"
                              checked={here}
                              onChange={(event) =>
                                void store.updateCard(card.id, {
                                  checklists: withLink(
                                    checklistId,
                                    item.id,
                                    event.target.checked ? current.id : null,
                                  ),
                                })
                              }
                            />
                            <span className="min-w-0 flex-1 truncate">{item.text}</span>
                            <span className="shrink-0 text-[10px] text-muted">
                              {ailleurs ? `sur « ${ailleurs.title} »` : checklistTitle}
                            </span>
                          </label>
                        )
                      })
                    )}
                  </div>
                ) : null}

                {/* Les étapes de cette page, rappelées sous son titre. */}
                {allItems.some((entry) => entry.item.pageId === current.id) ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {allItems
                      .filter((entry) => entry.item.pageId === current.id)
                      .map(({ item }) => (
                        <span
                          key={item.id}
                          className={cx(
                            'inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[11px]',
                            item.done && 'text-muted line-through',
                          )}
                        >
                          {item.done ? '✓' : '○'} {item.text}
                        </span>
                      ))}
                  </div>
                ) : null}
                {/*
                 * `key` : changer de page remonte l'éditeur. Sans cela TipTap
                 * garderait le contenu de la page précédente, qu'il ne lit
                 * qu'à sa création.
                 */}
                <RichText
                  key={current.id}
                  value={current.content}
                  onChange={(content) => touchPage(current.id, { content })}
                  onSave={leavePlan}
                  // Échap ne referme que le plan, et l'enregistre au passage.
                  onCancel={leavePlan}
                  contentClass="prose-card max-h-[60vh] min-h-[22rem] overflow-y-auto px-3 py-2 focus:outline-none"
                  actions={
                    <span className="text-[11px] text-muted">
                      Dernière modification le {formatInstant(current.updatedAt)}
                    </span>
                  }
                />
              </>
            ) : null}
          </div>
        ) : null}

        {/* Masqué, pas démonté : une description en cours d'écriture, une
            checklist à moitié saisie, tout est retrouvé tel quel au retour.
            Côte à côte, rien ne se masque — les deux sont là. */}
        <div
          className={cx(
            'flex flex-col gap-6',
            planMode && (split ? 'hidden xl:flex' : 'hidden'),
            split && 'order-1 min-w-0',
          )}
        >
        {/* Rangée d'ajout : fait naître les sections encore vides, à la Trello. */}
        <div className="flex flex-wrap items-center gap-1.5">
          {!show.due ? (
            <Button size="sm" onClick={() => openSection('due')}>
              🕐 Dates
            </Button>
          ) : null}
          {/* Toujours visible : une carte peut porter plusieurs checklists. */}
          <Button size="sm" onClick={() => void addChecklist()}>
            ☑ Checklist
          </Button>
          {!show.goal ? (
            <Button size="sm" onClick={() => openSection('goal')}>
              🎯 Objectif
            </Button>
          ) : null}
          {!show.labels ? (
            <Button
              size="sm"
              onClick={() => {
                openSection('labels')
                setLabelPickerOpen(true)
              }}
            >
              🏷 Étiquettes
            </Button>
          ) : null}
          <Button size="sm" onClick={() => fileInput.current?.click()}>
            📎 Pièce jointe
          </Button>
        </div>

        {/* ---------------------------------------------------- Attente, en brouillon */}
        {holding && !card.waiting ? (
          <Section icon="⏳" title="Mettre en attente">
            <TextInput
              autoFocus
              value={waitingReason}
              placeholder="En attente de quoi ? (devis, réponse de…)"
              onChange={(event) => setWaitingReason(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void confirmHold()
                }
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  cancelHold()
                }
              }}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-muted">Me relancer le</span>
              <DatePicker
                day={holdUntil}
                time={holdTime}
                withTime
                onSelect={(day, time) => {
                  setHoldUntil(day)
                  setHoldTime(time)
                }}
                onClear={() => {
                  setHoldUntil(null)
                  setHoldTime(null)
                }}
                trigger={(toggle) => (
                  <Button size="sm" onClick={toggle}>
                    📣{' '}
                    {holdUntil
                      ? `${dueDayFormatter.format(parseDay(holdUntil))}${
                          holdTime ? ` à ${holdTime}` : ''
                        }`
                      : 'Choisir une date'}
                  </Button>
                )}
              />
            </div>
            <div className="mt-2.5 flex items-center gap-1.5">
              <Button variant="primary" size="sm" onClick={() => void confirmHold()}>
                Mettre en attente
              </Button>
              <Button variant="ghost" size="sm" onClick={cancelHold}>
                Annuler
              </Button>
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              La carte partira dans {LIST_WAITING} une fois validée.
            </p>
          </Section>
        ) : null}

        {/* ---------------------------------------------------------------- Attente */}
        {card.waiting ? (
          <Section
            icon="⏳"
            title="En attente"
            action={
              <Button size="sm" onClick={() => void store.setCardWaiting(card.id, false)}>
                Retirer
              </Button>
            }
          >
            <TextInput
              ref={waitingInput}
              value={waitingReason}
              placeholder="En attente de quoi ? (devis, réponse de…)"
              onChange={(event) => setWaitingReason(event.target.value)}
              onBlur={saveWaitingReason}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
            />
            {/*
             * La relance : sans elle, une carte en attente dort dans WAITING
             * sans que rien ne la réveille. Le jour venu, elle se signale sur
             * le tableau et l'onglet porte une alerte.
             */}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-muted">Me relancer le</span>
              <DatePicker
                day={card.waitingUntil}
                time={card.waitingTime}
                withTime
                onSelect={(day, time) =>
                  void store.updateCard(card.id, { waitingUntil: day, waitingTime: time })
                }
                onClear={() =>
                  void store.updateCard(card.id, { waitingUntil: null, waitingTime: null })
                }
                trigger={(toggle) => (
                  <Button size="sm" onClick={toggle}>
                    📣{' '}
                    {card.waitingUntil
                      ? `${dueDayFormatter.format(parseDay(card.waitingUntil))}${
                          card.waitingTime ? ` à ${card.waitingTime}` : ''
                        }`
                      : 'Choisir une date'}
                  </Button>
                )}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              La carte est partie dans {LIST_WAITING}. La raison s'affiche dessus, sur le tableau.
            </p>
          </Section>
        ) : null}

        {/* -------------------------------------------------------- Envoi programmé */}
        {isModel && (card.schedule || opened.schedule === true) ? (
          <Section icon="🗓" title="Envoi programmé">
            <ScheduleEditor card={card} />
          </Section>
        ) : null}

        {/* -------------------------------------------------------------- Priorité */}
        <Section icon="⬆" title="Priorité">
          <PrioritySegments
            value={card.priority}
            onChange={(next) => void store.updateCard(card.id, { priority: next })}
          />
        </Section>

        {/* ------------------------------------------------------------ Étiquettes */}
        {show.labels ? (
          <Section
            icon="🏷"
            title="Étiquettes"
            action={
              <IconButton
                label="Choisir les étiquettes"
                onClick={() => setLabelPickerOpen((v) => !v)}
              >
                +
              </IconButton>
            }
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {card.labelIds.length === 0 ? (
                <span className="text-xs text-muted">Aucune étiquette pour l'instant.</span>
              ) : (
                store.labels
                  .filter((label) => card.labelIds.includes(label.id))
                  .map((label) => (
                    <span
                      key={label.id}
                      className="rounded-md border px-3 py-1 text-xs font-semibold"
                      style={chipStyle(label.color)}
                    >
                      {label.name}
                    </span>
                  ))
              )}
            </div>
            {labelPickerOpen ? (
              <div className="mt-2 flex flex-wrap gap-1.5 rounded-lg border border-line bg-surface-2/50 p-2">
                {store.labels.length === 0 ? (
                  <span className="text-xs text-muted">
                    Aucune étiquette — crée-les dans les réglages ⚙.
                  </span>
                ) : (
                  store.labels.map((label) => {
                    const on = card.labelIds.includes(label.id)
                    return (
                      <button
                        key={label.id}
                        type="button"
                        onClick={() => store.toggleCardLabel(card.id, label.id)}
                        className={cx(
                          'rounded border px-2 py-0.5 text-xs font-medium transition-opacity',
                          on ? 'ring-1 ring-accent' : 'opacity-60 hover:opacity-100',
                        )}
                        style={chipStyle(label.color)}
                      >
                        {on ? '✓ ' : ''}
                        {label.name}
                      </button>
                    )
                  })
                )}
              </div>
            ) : null}
          </Section>
        ) : null}

        {/* ----------------------------------------------------------- Description */}
        <Section
          icon="≡"
          title="Description"
          action={
            !editingDescription && card.description.trim() ? (
              <Button size="sm" onClick={() => setEditingDescription(true)}>
                Modifier
              </Button>
            ) : null
          }
        >
          {editingDescription ? (
            <RichText
              value={description}
              onChange={setDescription}
              onSave={saveDescription}
              onCancel={() => {
                setDescription(card.description)
                setEditingDescription(false)
              }}
            />
          ) : card.description.trim() ? (
            <button
              type="button"
              className="w-full cursor-text rounded-lg text-left"
              onClick={() => setEditingDescription(true)}
            >
              <div className="prose-card">
                {/* rehype-raw : rend le HTML inline du markdown (le <u> du souligné). */}
                <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw]}>
                  {card.description}
                </Markdown>
              </div>
            </button>
          ) : (
            <button
              type="button"
              className="w-full rounded-lg bg-surface-2 px-3 pt-2 pb-7 text-left text-sm text-muted transition-colors hover:bg-surface-2/70"
              onClick={() => setEditingDescription(true)}
            >
              Ajouter une description plus détaillée…
            </button>
          )}
        </Section>

        {/* -------------------------------------------------------------- Objectif */}
        {show.goal ? (
          <Section icon="🎯" title="Objectif">
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-44 flex-1">
                <span className="mb-1 block text-[11px] text-muted">Objectif SMART servi</span>
                <Select
                  value={card.goalId ?? ''}
                  onChange={(event) =>
                    store.updateCard(card.id, { goalId: event.target.value || null })
                  }
                >
                  <option value="">— Aucun —</option>
                  {/*
                   * Groupés par période, et chaque ligne porte SA fenêtre :
                   * un objectif hebdomadaire existe une fois par semaine, et
                   * quarante « Revue » identiques ne se choisissent pas.
                   */}
                  {GOAL_PERIODS.map((period) => {
                    const list = goalsOfPeriod(store.goals, period, today())
                    if (list.length === 0) return null
                    return (
                      <optgroup key={period} label={GOAL_PERIOD_LABELS[period]}>
                        {list.map((item) => (
                          <option key={item.id} value={item.id}>
                            {periodShort(item.period, item.startsOn)} ·{' '}
                            {item.title || 'Objectif sans titre'}
                          </option>
                        ))}
                      </optgroup>
                    )
                  })}
                </Select>
              </label>
              <label>
                <span className="mb-1 block text-[11px] text-muted">Contribution</span>
                <NumberField
                  min={0}
                  disabled={!goal}
                  value={card.contribution}
                  unit={goal?.unit}
                  aria-label="Contribution"
                  onChange={(next) => void store.updateCard(card.id, { contribution: next })}
                />
              </label>
            </div>
            <p className="mt-1.5 text-xs text-muted">
              {goal ? (
                <>
                  Cocher le rond ajoutera{' '}
                  <strong className="text-ink">{formatWithUnit(card.contribution, goal.unit)}</strong>{' '}
                  à « {goal.title} » · {periodShort(goal.period, goal.startsOn)} (cible :{' '}
                  {formatWithUnit(goal.target, goal.unit)}).
                </>
              ) : (
                "Rattache la tâche à un objectif pour qu'elle fasse avancer sa mesure une fois cochée."
              )}
            </p>
          </Section>
        ) : null}

        {/* ------------------------------------------------------------------ Dates */}
        {show.due ? (
          <Section icon="🕐" title="Échéance">
            <DatePicker
              day={card.dueOn}
              time={card.dueTime}
              withTime
              defaultOpen={opened.due === true && card.dueOn === null}
              onSelect={(day, time) => void store.updateCard(card.id, { dueOn: day, dueTime: time })}
              onClear={() => {
                setOpened((prev) => ({ ...prev, due: false }))
                void store.updateCard(card.id, { dueOn: null, dueTime: null })
              }}
              trigger={(toggle) => (
                <Button size="sm" onClick={toggle}>
                  📅{' '}
                  {card.dueOn
                    ? `${dueDayFormatter.format(parseDay(card.dueOn))}${card.dueTime ? ` à ${card.dueTime}` : ''}`
                    : 'Choisir une date'}
                </Button>
              )}
            />
          </Section>
        ) : null}

        {/* ------------------------------------------------------------- Checklists */}
        {(dragPreview ?? card.checklists).map((checklist) => {
          const checkedCount = checklist.items.filter((item) => item.done).length
          const adding = addingItem[checklist.id] === true
          const foreign = draggingItem !== null && homeOfDragged?.id !== checklist.id
          return (
            /*
             * Le cadre entier accueille une étape venue d'une AUTRE checklist :
             * viser une ligne au pixel près n'est plus nécessaire, le titre et
             * les marges font l'affaire. Les lignes, elles, gardent la main
             * (elles coupent la propagation) pour le placement fin.
             */
            <div
              key={checklist.id}
              className={cx(
                'rounded-lg transition-colors',
                foreign && 'outline-2 outline-dashed outline-accent/40 outline-offset-4',
                draggingChecklist === checklist.id && 'opacity-50',
              )}
              onDragOver={(event) => {
                // Une CHECKLIST traîne : c'est elle qui se replace, pas une étape.
                if (draggingChecklist) {
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  const box = event.currentTarget.getBoundingClientRect()
                  hoverChecklist(checklist.id, event.clientY > box.top + box.height / 2)
                  return
                }
                if (!draggingItem) return
                // Toujours accepter le dépôt — y compris dans les interstices de
                // SA propre checklist, sinon un lâcher entre deux lignes serait
                // refusé et annulerait le déplacement.
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                if (foreign) hoverMove(checklist.id, null, false)
              }}
              onDrop={(event) => {
                event.preventDefault()
                commitDrag()
              }}
            >
            <Section
              icon="☑"
              title={
                /*
                 * L'en-tête est la poignée : glisser le titre déplace toute la
                 * checklist. Les étapes ont déjà leur propre glissement — leur
                 * donner aussi celui-ci rendrait chaque geste ambigu.
                 */
                <span
                  draggable
                  title="Glisser le titre pour déplacer cette checklist"
                  className="inline-flex max-w-full cursor-grab items-center gap-1.5 active:cursor-grabbing"
                  onDragStart={(event) => {
                    event.stopPropagation()
                    setDraggingChecklist(checklist.id)
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragEnd={() => {
                    setDraggingChecklist(null)
                    setDragPreview(null)
                  }}
                >
                  <span aria-hidden className="text-[11px] leading-none text-muted opacity-50">
                    ⠿
                  </span>
                  <InlineEdit
                    value={checklist.title}
                    onSubmit={(next) => store.renameChecklist(card.id, checklist.id, next)}
                    className="text-sm font-semibold"
                    placeholder="Titre de la checklist"
                  />
                </span>
              }
              action={
                <div className="flex items-center gap-1">
                  {/* Le titre de la checklist, pas ses étapes : c'est le
                      chantier qui part sur le tableau, pas son détail. */}
                  <MakeCardButton
                    label="Faire une carte de cette checklist"
                    onCreate={() =>
                      store.createCardFromPart(
                        card.id,
                        `${card.title.trim()} : ${checklist.title.trim() || 'Checklist'}`,
                      )
                    }
                  />
                  <ConfirmButton
                    confirmLabel="Supprimer ?"
                    onConfirm={() => void store.removeChecklist(card.id, checklist.id)}
                  >
                    Supprimer
                  </ConfirmButton>
                </div>
              }
            >
              {checklist.items.length > 0 ? (
                <div className="mb-2 flex items-center gap-2">
                  <span className="w-9 shrink-0 text-right text-[11px] text-muted tabular-nums">
                    {Math.round((checkedCount / checklist.items.length) * 100)} %
                  </span>
                  <ProgressBar
                    ratio={checkedCount / checklist.items.length}
                    tone="ok"
                    className="flex-1"
                  />
                </div>
              ) : null}
              <ul className="mb-1.5 flex flex-col gap-1">
                {checklist.items.map((item) => {
                  // La carte née de l'étape, si elle attend : l'étape le dit.
                  const held = item.cardId
                    ? store.cards.find(
                        (entry) =>
                          entry.id === item.cardId &&
                          entry.archivedAt === null &&
                          entry.doneAt === null &&
                          entry.waiting,
                      )
                    : undefined
                  const draft =
                    stepHold &&
                    stepHold.checklistId === checklist.id &&
                    stepHold.itemId === item.id
                      ? stepHold
                      : null
                  return (
                  <Fragment key={item.id}>
                  <li
                    draggable
                    title="Glisser pour réordonner, ou vers l'agenda du jour (🗓) pour en faire un créneau"
                    onDragStart={(event) => {
                      // Depuis la case à cocher ou un bouton : pas de
                      // glissement, l'élément garde son rôle. Le texte, lui,
                      // se saisit — c'est l'essentiel de la ligne.
                      const origin = event.target as HTMLElement | null
                      if (origin?.closest('input, button, textarea')) {
                        event.preventDefault()
                        return
                      }
                      /*
                       * UN geste, DEUX destinations. L'état React porte le
                       * réordonnancement, que seules les checklists lisent ; le
                       * presse-papier du glissement porte la planification, que
                       * seul le rail lit. Chacun ignore l'autre, et c'est le
                       * lieu du lâcher qui tranche.
                       */
                      setDraggingItem({ checklistId: checklist.id, itemId: item.id })
                      setPlanPayload(event.dataTransfer, {
                        title: card.title.trim()
                          ? `${card.title.trim()} : ${item.text}`
                          : item.text,
                        labels: labelNames,
                      })
                    }}
                    onDragEnd={() => {
                      // Glissement abandonné (Échap, dépôt hors zone) :
                      // l'aperçu s'annule, l'ordre enregistré revient.
                      setDraggingItem(null)
                      setDragPreview(null)
                    }}
                    onDragOver={(event) => {
                      if (!draggingItem || draggingItem.itemId === item.id) return
                      event.preventDefault()
                      // Sans quoi le <ul> parent traiterait aussi le survol.
                      event.stopPropagation()
                      event.dataTransfer.dropEffect = 'move'
                      const box = event.currentTarget.getBoundingClientRect()
                      hoverMove(checklist.id, item.id, event.clientY > box.top + box.height / 2)
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      commitDrag()
                    }}
                    className={cx(
                      // Main pointée + fond au survol, comme sur Trello.
                      'group -mx-1.5 flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 transition-colors hover:bg-surface-2 active:cursor-grabbing',
                      // L'étape traînée est DÉJÀ à sa place d'arrivée : elle
                      // s'estompe pour se distinguer, aucun liseré n'est
                      // nécessaire puisque l'ordre affiché est le résultat.
                      draggingItem?.itemId === item.id &&
                        'bg-accent/10 opacity-60 ring-1 ring-accent/40',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-[var(--accent)]"
                      checked={item.done}
                      onChange={(event) =>
                        store.updateChecklistItem(card.id, checklist.id, item.id, {
                          done: event.target.checked,
                        })
                      }
                    />
                    <InlineEdit
                      value={item.text}
                      onSubmit={(text) =>
                        store.updateChecklistItem(card.id, checklist.id, item.id, { text })
                      }
                      className={cx(
                        'min-w-0 flex-1 text-sm',
                        item.done && 'text-muted line-through',
                      )}
                      placeholder="Texte de l'étape"
                    />
                    <DatePicker
                      day={item.dueOn}
                      time={item.dueTime}
                      withTime
                      onSelect={(day, time) =>
                        void store.updateChecklistItem(card.id, checklist.id, item.id, {
                          dueOn: day,
                          dueTime: time,
                        })
                      }
                      onClear={() =>
                        void store.updateChecklistItem(card.id, checklist.id, item.id, {
                          dueOn: null,
                          dueTime: null,
                        })
                      }
                      trigger={(toggle) =>
                        item.dueOn ? (
                          <button
                            type="button"
                            onClick={toggle}
                            title="Échéance de l'étape"
                            className={cx(
                              'rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
                              item.done
                                ? 'border-line bg-surface-2 text-muted'
                                : ITEM_DUE_TONES[dueTone(item.dueOn)],
                            )}
                          >
                            📅 {formatDue(item.dueOn)}
                            {item.dueTime ? ` · ${item.dueTime}` : ''}
                          </button>
                        ) : (
                          <IconButton
                            label="Échéance de l'étape"
                            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                            onClick={toggle}
                          >
                            🕐
                          </IconButton>
                        )
                      }
                    />
                    <IconButton
                      label={
                        item.pageId
                          ? 'Ouvrir la page de cette étape'
                          : 'Créer la page de cette étape'
                      }
                      className={cx(
                        // Liée : l'icône reste visible, c'est une information.
                        item.pageId
                          ? 'text-accent'
                          : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                      )}
                      onClick={() => void openItemPage(checklist.id, item)}
                    >
                      📄
                    </IconButton>
                    {held ? (
                      <span
                        role="img"
                        aria-label={
                          held.waitingReason ? `En attente : ${held.waitingReason}` : 'En attente'
                        }
                        title={
                          held.waitingReason
                            ? `En attente : ${held.waitingReason}`
                            : `En attente, dans ${LIST_WAITING}`
                        }
                        className="inline-flex size-7 shrink-0 items-center justify-center text-sm"
                      >
                        ⏳
                      </span>
                    ) : item.done ? null : (
                      <IconButton
                        label="Mettre cette étape en attente"
                        className={cx(
                          draft
                            ? 'bg-warn/15'
                            : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                        )}
                        onClick={() =>
                          setStepHold(
                            draft
                              ? null
                              : {
                                  checklistId: checklist.id,
                                  itemId: item.id,
                                  reason: '',
                                  until: null,
                                  time: null,
                                },
                          )
                        }
                      >
                        ⏳
                      </IconButton>
                    )}
                    <MakeCardButton
                      // Déjà née : l'icône reste visible et le dit, pour ne pas
                      // créer deux fois la même carte sans s'en apercevoir.
                      done={item.cardId != null}
                      label={
                        item.cardId
                          ? 'Carte déjà créée pour cette étape'
                          : 'Faire une carte de cette étape'
                      }
                      onCreate={() =>
                        store.createCardFromPart(
                          card.id,
                          `${card.title.trim()} : ${item.text.trim()}`,
                          { checklistId: checklist.id, itemId: item.id },
                        )
                      }
                    />
                    <IconButton
                      label="Retirer"
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={() => store.removeChecklistItem(card.id, checklist.id, item.id)}
                    >
                      ✕
                    </IconButton>
                  </li>
                  {draft ? (
                    <li className="mb-1 ml-6 flex flex-col gap-1.5 rounded-lg border border-warn/40 bg-warn/5 p-2">
                      <TextInput
                        autoFocus
                        value={draft.reason}
                        placeholder="En attente de quoi ? (devis, réponse de…)"
                        onChange={(event) => {
                          const reason = event.target.value
                          setStepHold((prev) => prev && { ...prev, reason })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            void confirmStepHold()
                          }
                          if (event.key === 'Escape') {
                            // Annule le brouillon, sans refermer la fiche.
                            event.stopPropagation()
                            setStepHold(null)
                          }
                        }}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-muted">Me relancer le</span>
                        <DatePicker
                          day={draft.until}
                          time={draft.time}
                          withTime
                          onSelect={(day, time) =>
                            setStepHold((prev) => prev && { ...prev, until: day, time })
                          }
                          onClear={() =>
                            setStepHold((prev) => prev && { ...prev, until: null, time: null })
                          }
                          trigger={(toggle) => (
                            <Button size="sm" onClick={toggle}>
                              📣{' '}
                              {draft.until
                                ? `${dueDayFormatter.format(parseDay(draft.until))}${
                                    draft.time ? ` à ${draft.time}` : ''
                                  }`
                                : 'Choisir une date'}
                            </Button>
                          )}
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button variant="primary" size="sm" onClick={() => void confirmStepHold()}>
                          Mettre en attente
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setStepHold(null)}>
                          Annuler
                        </Button>
                      </div>
                      <p className="text-[11px] text-muted">
                        {item.cardId
                          ? `La carte de cette étape partira dans ${LIST_WAITING}.`
                          : `Une carte liée à l'étape partira dans ${LIST_WAITING} : la cocher cochera l'étape.`}
                      </p>
                    </li>
                  ) : null}
                  </Fragment>
                  )
                })}
              </ul>
              {adding ? (
                <form
                  className="flex flex-col gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void submitItemForm(checklist.id)
                  }}
                >
                  <TextInput
                    autoFocus
                    ref={(el: HTMLInputElement | null) => {
                      itemInputs.current[checklist.id] = el
                    }}
                    defaultValue=""
                    placeholder="Ajouter un élément puis Entrée…"
                    // Une liste collée devient une étape par ligne. Un collé
                    // d'une seule ligne garde le comportement normal.
                    onPaste={(event) => {
                      const lignes = splitPastedItems(
                        event.clipboardData.getData('text/plain'),
                      )
                      if (lignes.length < 2) return
                      event.preventDefault()
                      void store.addChecklistItems(card.id, checklist.id, lignes)
                    }}
                    onKeyDown={(event) => {
                      // Entrée traitée explicitement : ne dépend pas de la
                      // soumission implicite du navigateur.
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void submitItemForm(checklist.id)
                      }
                      if (event.key === 'Escape') {
                        event.stopPropagation()
                        setAddingItem((prev) => ({ ...prev, [checklist.id]: false }))
                      }
                    }}
                  />
                  <div className="flex gap-1.5">
                    <Button type="submit" variant="primary" size="sm">
                      Ajouter
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setAddingItem((prev) => ({ ...prev, [checklist.id]: false }))
                      }
                    >
                      Terminé
                    </Button>
                  </div>
                </form>
              ) : (
                <Button
                  size="sm"
                  onClick={() => setAddingItem((prev) => ({ ...prev, [checklist.id]: true }))}
                >
                  Ajouter un élément
                </Button>
              )}
            </Section>
            </div>
          )
        })}

        {/* --------------------------------------------------------- Pièces jointes */}
        {show.files ? (
          <Section
            icon="📎"
            title="Pièces jointes"
            action={
              <Button size="sm" onClick={() => fileInput.current?.click()}>
                Ajouter
              </Button>
            }
          >
            <ul className="flex flex-col gap-1.5">
              {attachments.map((file) => {
                const url = file.url
                const isImage = file.mime.startsWith('image/')
                return (
                  <li
                    key={file.id}
                    className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2 py-1.5"
                  >
                    {isImage && url ? (
                      <button
                        type="button"
                        title="Voir en grand"
                        className="shrink-0 rounded focus-visible:ring-2 focus-visible:ring-accent"
                        onClick={() => setPreview(file)}
                      >
                        <img src={url} alt="" className="size-9 rounded object-cover" />
                      </button>
                    ) : (
                      <span className="grid size-9 shrink-0 place-items-center rounded bg-surface-2 text-sm">
                        📄
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{file.name}</span>
                      <span className="block text-[11px] text-muted">{formatBytes(file.size)}</span>
                    </span>
                    {url && isImage ? (
                      <button
                        type="button"
                        className="rounded-md px-2 py-1 text-xs text-accent hover:bg-surface-2"
                        onClick={() => setPreview(file)}
                      >
                        Ouvrir
                      </button>
                    ) : null}
                    {url && !isImage ? (
                      <a
                        href={url}
                        download={file.name}
                        className="rounded-md px-2 py-1 text-xs text-accent hover:bg-surface-2"
                      >
                        Ouvrir
                      </a>
                    ) : null}
                    <IconButton
                      label="Supprimer la pièce jointe"
                      onClick={() => store.removeAttachment(card.id, file.id)}
                    >
                      ✕
                    </IconButton>
                  </li>
                )
              })}
            </ul>
            <p className="mt-1.5 text-[11px] text-muted">
              {formatAmount(MAX_ATTACHMENT_BYTES / 1024 / 1024)} Mo maximum par fichier.
            </p>
          </Section>
        ) : null}

        {/* Au pied de la carte, sur le bureau : une checklist de plus pour la
            carte ouverte. Pas une tâche — elle se crée par le « + » des
            onglets (demande user). */}
        {inline ? (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => void addChecklist()}
          >
            + Ajouter une checklist
          </Button>
        ) : null}

        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => void addFiles(event.target.files)}
        />

        {/* Dans le body, pas dans la fiche : l'aperçu doit passer au-dessus du
            rail (z-60), hors d'atteinte depuis le contexte d'empilement de la
            modale (z-50). */}
        {preview
          ? createPortal(
              <AttachmentPreview file={preview} onClose={() => setPreview(null)} />,
              document.body,
            )
          : null}
        </div>

        {/* Barre du bas : une seule chose à l'écran à la fois, la carte OU le
            plan. Même parti pris que la barre du tableau — des icônes au
            trait, pas du texte. Collante : elle reste atteignable sur une
            fiche longue. Côte à côte, elle n'a plus rien à faire basculer. */}
        <div
          className={cx(
            'sticky bottom-0 -mx-4 -mb-5 mt-1 flex items-center justify-center gap-1 rounded-b-xl border-t border-line bg-surface px-4 py-2',
            // Côte à côte, elle n'a plus rien à faire basculer — mais sous
            // 1280 px les deux ne tiennent pas, et elle reprend son office.
            // `order-3` : en grille, l'ordre par défaut la mettrait AVANT la
            // carte et le plan, qui portent le leur.
            split && 'order-3 xl:hidden',
          )}
        >
          {CARD_TABS.map(([tab, label]) => {
            const active = tab === 'plan' ? planMode : !planMode
            return (
              <button
                key={tab}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={active}
                onClick={() => (tab === 'plan' ? enterPlan() : leavePlan())}
                className={cx(
                  'relative inline-flex h-9 w-16 items-center justify-center rounded-lg transition-colors',
                  active ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink',
                )}
              >
                <CardTabIcon tab={tab} />
                {/* Un point dit qu'il y a déjà un plan, sans quitter la carte. */}
                {tab === 'plan' && pages.length > 0 ? (
                  <span className="absolute top-2 right-4 size-1.5 rounded-full bg-accent" />
                ) : null}
              </button>
            )
          })}
        </div>
      </div>
  )

  /*
   * À même la colonne du milieu : pas de voile, pas de fenêtre, et la fiche
   * défile dans la place qu'on lui donne. Les marges négatives de la barre du
   * bas (`-mx-4 -mb-5`) attendent ce rembourrage-là — il est le même que celui
   * de la fenêtre.
   */
  if (inline) {
    return (
      <div ref={frame} className="flex min-h-0 w-full flex-col">
        <div className="border-b border-line px-4 pt-2 pb-3">{header}</div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-5">{body}</div>
      </div>
    )
  }

  return (
    <Modal open wide onClose={onClose} title={header}>
      {body}
    </Modal>
  )
}

const CARD_TABS = [
  ['card', 'Carte'],
  ['plan', 'Plan de travail'],
] as const

/** Icônes de la barre du bas, au trait comme celles de la barre du tableau. */
function CardTabIcon({ tab }: { tab: (typeof CARD_TABS)[number][0] }) {
  return (
    <svg
      aria-hidden
      width={19}
      height={19}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {tab === 'card' ? (
        // Une fiche : le cadre, et ses lignes de texte.
        <>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M7 9.5h10M7 14h6" />
        </>
      ) : (
        // Une boussole : par où on compte passer.
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8 4.8-2.2z" />
        </>
      )}
    </svg>
  )
}

/**
 * Les objectifs d'une période, fenêtres en cours ou à venir d'abord, puis les
 * passées de la plus récente à la plus ancienne. Sans cet ordre, la semaine du
 * jour se retrouverait noyée au milieu de toutes les autres.
 */
function goalsOfPeriod(goals: Goal[], period: GoalPeriod, day: string): Goal[] {
  const open = (goal: Goal) => (goal.dueOn >= day ? 0 : 1)
  return goals
    .filter((goal) => goal.period === period)
    .sort((a, b) =>
      open(a) !== open(b)
        ? open(a) - open(b)
        : open(a) === 0
          ? a.startsOn.localeCompare(b.startsOn)
          : b.startsOn.localeCompare(a.startsOn),
    )
}

/**
 * « En carte » : une checklist ou une étape part sur le tableau.
 *
 * Le bouton dit ce qu'il a fait pendant une seconde. Sans cela rien ne
 * confirmerait la création — la nouvelle carte naît dans TODAY, loin des yeux
 * de qui travaille dans la fiche.
 */
function MakeCardButton({
  label,
  onCreate,
  done: already = false,
}: {
  label: string
  onCreate: () => Promise<unknown>
  /** La carte existe déjà : l'icône le montre en permanence. */
  done?: boolean
}) {
  const [flash, setFlash] = useState(false)
  const done = flash || already

  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash(false), 1600)
    return () => clearTimeout(timer)
  }, [flash])

  return (
    <IconButton
      // L'accusé de réception ne dure qu'un instant ; passé lui, le libellé
      // de l'appelant reprend la main et dit l'état durable.
      label={flash ? 'Carte créée dans TODAY' : label}
      className={cx(done && 'text-ok')}
      onClick={async () => {
        await onCreate()
        setFlash(true)
      }}
    >
      {done ? '✓' : '🗂'}
    </IconButton>
  )
}

/** Le texte d'une étape, débarrassé de son marqueur de liste. */
function cleanItem(line: string): string {
  return line
    .trim()
    // Puce ou numérotation en tête, et la case à cocher d'une liste markdown.
    .replace(/^([-–—*•·+>]|\d+[.)])\s*/, '')
    .replace(/^\[[ xX]?\]\s*/, '')
    .trim()
}

/**
 * Un texte collé dans le champ d'ajout, découpé en étapes.
 *
 * D'abord par lignes — y compris un `\r` seul, que certaines sources
 * produisent encore. À défaut, sur UNE seule ligne : un champ de saisie écrase
 * les retours à la ligne d'un collé, et « -A -B -C » arrive alors d'un bloc.
 * Ce second découpage exige que le texte COMMENCE par une puce, sinon « Mise à
 * jour - menu » se retrouverait coupé en deux.
 */
function splitPastedItems(raw: string): string[] {
  const lignes = raw.split(/[\r\n]+/).map(cleanItem).filter(Boolean)
  if (lignes.length > 1) return lignes

  const seule = raw.trim()
  if (!/^[-–—*•·]/.test(seule)) return lignes
  const morceaux = seule.split(/\s+[-–—*•·]\s*/).map(cleanItem).filter(Boolean)
  return morceaux.length > 1 ? morceaux : lignes
}

/** Toute capture d'écran arrive sous le même « image.png » : on l'horodate. */
function stamped(file: File): File {
  if (file.name !== '' && file.name !== 'image.png') return file
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const ext = (file.type.split('/')[1] ?? 'png').replace(/[^a-z0-9]/gi, '')
  return new File([file], `capture-${stamp}.${ext}`, { type: file.type })
}

/**
 * Image jointe en grand : pas une `Modal` — ni cadre, ni en-tête, l'image
 * prend la place qu'elle peut.
 */
function AttachmentPreview({ file, onClose }: { file: Attachment; onClose: () => void }) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    // En capture : sinon le même Échap fermerait la fiche dessous du même coup.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      closeRef.current()
    }
    document.addEventListener('keydown', onKey, { capture: true })
    return () => document.removeEventListener('keydown', onKey, { capture: true })
  }, [])

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-3 bg-black/80 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <img
        src={file.url}
        alt={file.name}
        className="max-h-[82vh] max-w-full rounded-lg object-contain shadow-2xl"
      />
      <div className="flex items-center gap-2 text-xs text-white">
        <span className="max-w-[40vw] truncate">{file.name}</span>
        <a
          href={file.url}
          download={file.name}
          className="rounded-md bg-white/15 px-2 py-1 hover:bg-white/25"
        >
          Télécharger
        </a>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md bg-white/15 px-2 py-1 hover:bg-white/25"
        >
          Fermer
        </button>
      </div>
    </div>
  )
}

/**
 * Programmation d'envoi d'une carte modèle.
 *
 * La liste de destination se choisit parmi celles du tableau, ou se saisit
 * librement : dans ce cas elle sera **créée** le jour de l'envoi. C'est
 * pourquoi elle est mémorisée par nom et non par identifiant.
 */
/** Valeur sentinelle du menu : saisir un nom de liste qui n'existe pas encore. */
function ScheduleEditor({ card }: { card: Card }) {
  const store = useStore()
  const schedule = card.schedule
  const lists = store.lists
    .filter((item) => item.boardId === card.boardId && item.archivedAt === null && !item.isTemplate)
    .sort(byPosition)

  if (!schedule) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted">
          Le jour venu, une copie de cette carte partira dans la liste choisie. L'original reste
          ici. Toutes les automatisations se retrouvent aussi sous ⚡, en haut à droite.
        </p>
        <Button
          size="sm"
          variant="primary"
          className="self-start"
          onClick={() =>
            store.setCardSchedule(
              card.id,
              makeSchedule(lists[0]?.name ?? 'À faire', addDays(today(), 1)),
            )
          }
        >
          Automatiser cette carte
        </Button>
      </div>
    )
  }

  const set = (patch: Partial<CardSchedule>) =>
    store.setCardSchedule(card.id, { ...schedule, ...patch })

  return (
    <div className="flex flex-col gap-3">
      {/* Le même formulaire que la vue Automatisations : un seul comportement
          à maintenir, quel que soit l'endroit d'où on le règle. */}
      <AutomationFields boardId={card.boardId} schedule={schedule} set={set} />

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
        <span className="mr-auto text-xs text-muted">
          {schedule.active ? describeSchedule(schedule) : 'envoi suspendu'}
          {schedule.lastRunOn ? ` · dernier envoi le ${formatFullDay(schedule.lastRunOn)}` : ''}
        </span>
        <Button size="sm" onClick={() => set({ active: !schedule.active })}>
          {schedule.active ? '⏸ Suspendre' : '▶ Réactiver'}
        </Button>
        <Button size="sm" onClick={() => store.sendModelNow(card.id)}>
          Envoyer maintenant
        </Button>
        <ConfirmButton
          confirmLabel="Retirer ?"
          onConfirm={() => store.setCardSchedule(card.id, null)}
        >
          Retirer
        </ConfirmButton>
      </div>
    </div>
  )
}

/** En-tête de section à la Trello : icône, titre, action à droite, contenu aligné. */
function Section({
  icon,
  title,
  action,
  children,
}: {
  icon: string
  title: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section>
      <div className="mb-2 flex min-h-7 items-center gap-2.5">
        <span aria-hidden className="w-5 text-center text-base leading-none">
          {icon}
        </span>
        <div className="min-w-0 flex-1 text-sm font-semibold">{title}</div>
        {action}
      </div>
      <div className="pl-[1.875rem]">{children}</div>
    </section>
  )
}

/**
 * Les actions d'une page du carnet, au clic droit sur son onglet.
 *
 * C'était une ligne de boutons sous la barre d'onglets : le titre de la page
 * y était répété alors que l'onglet juste au-dessus le portait déjà, et la
 * ligne mangeait la largeur de l'éditeur (demande user). Ici il faut venir
 * les chercher, et le nombre d'étapes rattachées est écrit sur le bouton —
 * c'est ce qui se détache avec la page.
 *
 * Porté dans `document.body` : dans le bureau d'ONGOING le plan vit dans un
 * conteneur qui défile, et un `fixed` y serait collé au conteneur.
 */
function PageMenu({
  page,
  linked,
  x,
  y,
  onClose,
  onRename,
  onLink,
  onDelete,
}: {
  page: WorkPage
  linked: number
  x: number
  y: number
  onClose: () => void
  onRename: () => void
  onLink: () => void
  onDelete: () => void
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // En capture : l'Échap referme le menu, pas la fiche derrière lui.
      event.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, { capture: true })
    return () => document.removeEventListener('keydown', onKey, { capture: true })
  }, [onClose])

  return createPortal(
    <>
      {/* Voile transparent : un clic hors du menu le referme. */}
      <div className="fixed inset-0 z-[60]" onMouseDown={onClose} onContextMenu={onClose} />
      <div
        className="fixed z-[61] w-60 rounded-xl border border-line bg-surface p-3 shadow-xl"
        // Collé au curseur, puis ramené dans l'écran s'il déborde en bas.
        style={{ left: Math.min(x, Math.max(8, window.innerWidth - 248)), top: Math.min(y, Math.max(8, window.innerHeight - 200)) }}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs font-semibold text-muted">
            Page « {page.title.trim() || 'Sans titre'} »
          </span>
          <IconButton label="Fermer" onClick={onClose}>
            ✕
          </IconButton>
        </div>

        <Button size="sm" variant="subtle" className="w-full" onClick={onRename}>
          Renommer
        </Button>
        <Button size="sm" variant="subtle" className="mt-1.5 w-full" onClick={onLink}>
          🔗 Étapes rattachées{linked ? ` (${linked})` : ''}
        </Button>

        <div className="my-2 border-t border-line" />

        <ConfirmButton
          className="w-full"
          confirmLabel="Supprimer la page — définitif"
          onConfirm={onDelete}
        >
          Supprimer cette page
        </ConfirmButton>
      </div>
    </>,
    document.body,
  )
}
