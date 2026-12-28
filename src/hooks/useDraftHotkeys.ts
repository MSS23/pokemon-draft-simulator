/**
 * Keyboard-first drafting for the live room and the mock draft: "/" search, arrows move the
 * highlighted Pokemon, Enter selects it, Q queues it, Esc clears, "?" shows the list.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

export type DraftHotkey = 'search' | 'up' | 'down' | 'left' | 'right' | 'select' | 'queue' | 'clear' | 'help'

export const DRAFT_HOTKEYS: { keys: string[]; label: string }[] = [
  { keys: ['/'], label: 'Search the pool' },
  { keys: ['↑', '↓'], label: 'Move the highlight' },
  { keys: ['Enter'], label: 'Select, then confirm' },
  { keys: ['Q'], label: 'Add to queue' },
  { keys: ['Esc'], label: 'Clear search or selection' },
  { keys: ['?'], label: 'Show these shortcuts' },
]

const KEYS: Record<string, DraftHotkey> = {
  '/': 'search', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Enter: 'select', q: 'queue', Q: 'queue', Escape: 'clear', '?': 'help',
}
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
/** These own their keys: a menu's arrows, a dialog's Enter and Esc. */
const OWN_KEYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="combobox"], [role="slider"], [role="tablist"], [role="radiogroup"]'

type KeyLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'repeat' | 'defaultPrevented' | 'target'>

/**
 * What a key press means, or null when it is not ours. Only Esc gets through from a field, and Up / Down
 * from the pool's own search: they step into the results. Enter in a field never selects.
 */
export function draftHotkey(e: KeyLike, searchId?: string): DraftHotkey | null {
  const action = KEYS[e.key]
  if (!action || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return null
  const el = e.target instanceof Element ? e.target : null
  if (el?.closest(OWN_KEYS)) return null
  const field = el?.closest(FIELD)
  if (field) return action === 'clear' || (field.id === searchId && (action === 'up' || action === 'down')) ? action : null
  // Enter on a focused button or link is that control's own; a held key must never confirm.
  if (action === 'select' && (e.repeat || el?.closest('button, a, summary, [role="button"]'))) return null
  if (action === 'queue' && e.repeat) return null
  return action
}

interface PoolKeyboard {
  /** Pool ids in the order shown. */
  ids: string[]
  /** The pool's box: takes focus while the arrows are used, and holds the [data-pool-id] elements. */
  containerRef: RefObject<HTMLElement | null>
  searchId: string
  query: string
  onClearQuery: () => void
  onSelect: (id: string | null) => void
  onQueue: (id: string) => void
  /** Clears a pending selection first; true when there was one. */
  onClearSelection?: () => boolean
  onHelp: () => void
  enabled?: boolean
}

/** Cards in one row of the pool grid (1 for a list). */
const columnsIn = (box: HTMLElement | null): number => {
  const grid = box?.querySelector('[data-pool-grid]')
  return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1 : 1
}

/** Keyboard control of a pool. Returns the highlighted id, null when there is none. */
export function usePoolKeyboard(options: PoolKeyboard): string | null {
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const index = useRef(0)
  const latest = useRef({ ...options, highlighted })
  useEffect(() => { latest.current = { ...options, highlighted } })

  // A new search starts from its first result.
  useEffect(() => { index.current = 0; setHighlighted(null) }, [options.query])

  const onKey = useCallback((e: KeyboardEvent) => {
    const o = latest.current
    const action = draftHotkey(e, o.searchId)
    if (!action) return
    const box = o.containerRef.current
    const current = o.highlighted && o.ids.includes(o.highlighted) ? o.highlighted : null

    if (action === 'search') {
      e.preventDefault()
      const field = document.getElementById(o.searchId) as HTMLInputElement | null
      field?.focus()
      field?.select()
    } else if (action === 'help') {
      e.preventDefault()
      o.onHelp()
    } else if (action === 'clear') {
      const field = e.target instanceof Element ? e.target.closest<HTMLElement>(FIELD) : null
      if (field) {
        // Other fields (chat, a filter) keep their own Esc.
        if (field.id !== o.searchId) return
        field.blur()
        if (o.query) o.onClearQuery()
      } else if (o.onClearSelection?.()) return
      else if (current) setHighlighted(null)
      else if (o.query) o.onClearQuery()
    } else if (action === 'select') {
      e.preventDefault()
      o.onSelect(current)
    } else if (action === 'queue') {
      if (current) o.onQueue(current)
    } else {
      const columns = columnsIn(box)
      if (!o.ids.length || (columns === 1 && (action === 'left' || action === 'right'))) return
      e.preventDefault()
      const step = { up: -columns, down: columns, left: -1, right: 1 }[action]
      // The highlighted Pokemon was drafted (or none yet): carry on from the same place in the list.
      const at = current ? o.ids.indexOf(current) + step : index.current
      if (current && (at < 0 || at >= o.ids.length)) return
      index.current = Math.min(at, o.ids.length - 1)
      setHighlighted(o.ids[index.current])
      box?.focus({ preventScroll: true })
    }
  }, [])

  const enabled = options.enabled ?? true
  useEffect(() => {
    if (!enabled) return
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled, onKey])

  useEffect(() => {
    if (!highlighted) return
    const items = options.containerRef.current?.querySelectorAll<HTMLElement>('[data-pool-id]') ?? []
    ;[...items].find(el => el.dataset.poolId === highlighted)?.scrollIntoView?.({ block: 'nearest' })
  }, [highlighted, options.containerRef])

  return highlighted && options.ids.includes(highlighted) ? highlighted : null
}
