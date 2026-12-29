/** What the room says when the server (or the mock timer) picks for a player. */
import { notify } from '@/lib/notifications'
import { formatPokemonName } from '@/utils/pokemon'

export type AutoPickSource = 'queue' | 'best_available' | 'cheapest'

/** One committed pick, as the transaction that made it returned it. Never fill it from the draft's current turn. */
export interface AutoPickRecord {
  pickId: string
  teamId: string
  name?: string
  source?: AutoPickSource
}

export function autoPickNotice({ name, source, own, teamName, reason = 'timeout' }: {
  /** Stored name or slug; undefined when the server did not say. */
  name?: string
  /** Only what the tick reply said. Leave it out rather than guess: the message is then neutral. */
  source?: AutoPickSource
  /** The viewer's own team. A rival's queue is private, so their source is never named. */
  own: boolean
  /** The picking team, for everyone else's line. */
  teamName?: string
  reason?: 'timeout' | 'auto_draft'
}): { title: string; message: string } {
  const mon = name ? formatPokemonName(name) : 'A Pokémon'
  if (!own) return { title: 'Auto-pick', message: `${mon} was auto-picked${teamName ? ` for ${teamName}` : ''}.` }
  const title = `${mon} was auto-picked for you`
  if (reason === 'auto_draft') return { title, message: source === 'queue' ? 'Instant queue picks are on, so we took the first available Pokémon in your queue.' : 'Instant queue picks are on.' }
  if (source === 'queue') return { title, message: 'Time ran out, so we took the first available Pokémon in your queue.' }
  if (source === 'best_available') return { title, message: 'Time ran out and nothing in your queue could be drafted, so we took the best available you can afford, by points.' }
  if (source === 'cheapest') return { title, message: 'Time ran out and nothing in your queue could be drafted, so we took the cheapest legal Pokémon.' }
  return { title, message: 'Time ran out before you picked.' }
}

const MAX_REMEMBERED = 500
/** Pick id -> whether the notice named the source. A pick id is never reused, so an entry never needs to expire. */
const shown = new Map<string, boolean>()

/**
 * True the first time a pick is announced. The tick reply and the refreshed draft both report it, in
 * any order and again after a reconnect. A reply that knows the source still gets through after a
 * neutral notice: post both with `autoPickToastId` and it replaces it.
 */
export function claimAutoPickNotice(pickId: string, sourced = false): boolean {
  const before = shown.get(pickId)
  if (before !== undefined && (before || !sourced)) return false
  if (shown.size >= MAX_REMEMBERED) shown.delete(shown.keys().next().value!)
  shown.set(pickId, sourced)
  return true
}

export const autoPickToastId = (pickId: string) => `auto-pick:${pickId}`

/** Shows one pick once: the personal notice only to the team that got it, a line naming that team to everyone else. */
export function announceAutoPick(pick: AutoPickRecord, { viewerTeamId, teamName, reason }: {
  viewerTeamId: string | null | undefined
  teamName?: string
  reason?: 'timeout' | 'auto_draft'
}): void {
  const own = pick.teamId === viewerTeamId
  if (!claimAutoPickNotice(pick.pickId, own && !!pick.source)) return
  const { title, message } = autoPickNotice({ name: pick.name, source: pick.source, own, teamName, reason })
  notify.info(title, message, { duration: own ? 10000 : 4000, id: autoPickToastId(pick.pickId) })
}

/** The committed pick in a tick reply, or null when it did not make one. */
export function pickFromTick(reply: { action?: string; pickId?: string; teamId?: string; detail?: string; source?: AutoPickSource }): AutoPickRecord | null {
  return reply.action === 'auto_picked' && reply.pickId && reply.teamId
    ? { pickId: reply.pickId, teamId: reply.teamId, name: reply.detail, source: reply.source }
    : null
}
