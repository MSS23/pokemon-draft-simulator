/** What the room says when the server (or the mock timer) picks for a player. Pure apart from the repeat guard. */
import { formatPokemonName } from '@/utils/pokemon'

export type AutoPickSource = 'queue' | 'best_available' | 'cheapest'

export function autoPickNotice({ name, source, own, reason = 'timeout' }: {
  /** Stored name or slug; undefined when the server did not say. */
  name?: string
  /** Only what the tick reply said. Leave it out rather than guess: the message is then neutral. */
  source?: AutoPickSource
  /** The viewer's own team. A rival's queue is private, so their source is never named. */
  own: boolean
  reason?: 'timeout' | 'auto_draft'
}): { title: string; message: string } {
  const mon = name ? formatPokemonName(name) : 'A Pokémon'
  if (!own) return { title: 'Auto-pick', message: `Time ran out. ${mon} was auto-picked.` }
  const title = `${mon} was auto-picked for you`
  if (reason === 'auto_draft') return { title, message: source === 'queue' ? 'Auto-draft is on, so we took the first available Pokémon in your queue.' : 'Auto-draft is on.' }
  if (source === 'queue') return { title, message: 'Time ran out, so we took the first available Pokémon in your queue.' }
  if (source === 'best_available') return { title, message: 'Time ran out and nothing in your queue could be drafted, so we took the best available you can afford, by points.' }
  if (source === 'cheapest') return { title, message: 'Time ran out and nothing in your queue could be drafted, so we took the cheapest legal Pokémon.' }
  return { title, message: 'Time ran out before you picked.' }
}

const REPEAT_MS = 30_000
const shown = new Map<string, { at: number; sourced: boolean }>()

/**
 * True the first time a turn's auto-pick is announced. The tick reply and the
 * refreshed draft state both report it, in any order, so a reply that knows the
 * source still gets through after a neutral notice: post both with
 * `autoPickToastId` and it replaces it. An undone turn can be announced again.
 */
export function claimAutoPickNotice(draftId: string, turn: number, { sourced = false, now = Date.now() } = {}): boolean {
  for (const [key, { at }] of shown) if (now - at >= REPEAT_MS) shown.delete(key)
  const key = autoPickToastId(draftId, turn)
  const before = shown.get(key)
  if (before && (before.sourced || !sourced)) return false
  shown.set(key, { at: now, sourced })
  return true
}

export const autoPickToastId = (draftId: string, turn: number) => `auto-pick:${draftId}:${turn}`
