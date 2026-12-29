/**
 * Free agency rules: the weekly run time and the points a claim costs. Pure. The claim order itself comes from
 * `waiver_priority_order` (migration 066), which `run_waiver_claims` uses too.
 */
import type { StandingsTiebreak } from './league-standings'
import { localToUtc } from './draft-clock'
import { zoned } from './trade-deadline'

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
/** Claims one team can have waiting at a time. */
export const MAX_PENDING_CLAIMS = 10
export const NO_PRICE = 'This Pokémon has no price in this draft, so it cannot be claimed.'

/** The Pokemon ids a built-in draft allows (settings.allowedPokemonIds), or null when it saved none: resolve_draft_pick_rule in TypeScript. */
export function savedAllowlist(draftSettings: unknown): Set<string> | null {
  const ids = (draftSettings as { allowedPokemonIds?: unknown } | null | undefined)?.allowedPokemonIds
  return Array.isArray(ids) && ids.length ? new Set(ids as string[]) : null
}

export interface WaiverRun {
  /** Claims wait for the weekly run. false = first come, first served, at once. */
  weekly: boolean
  /** 0 = Sunday. */
  day: number
  /** HH:MM on the league's clock. */
  time: string
}

export const isRunTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)

export function readWaiverRun(settings: unknown): WaiverRun {
  const s = (settings ?? {}) as { waiverPriority?: unknown; waiverRunDay?: unknown; waiverRunTime?: unknown }
  const day = s.waiverRunDay
  return {
    weekly: s.waiverPriority === 'inverse_standings',
    day: typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6 ? day : 3,
    time: isRunTime(s.waiverRunTime) ? s.waiverRunTime : '09:00',
  }
}

/** The weekly runs around `now`, oldest first, always at the same wall-clock time. One a clock change skips runs after the jump. */
function runsAround(run: WaiverRun, timeZone: string, now: Date): Date[] {
  const [hour, minute] = run.time.split(':').map(Number)
  const z = zoned(now, timeZone)
  return [-7, 0, 7].map(offset => {
    const d = new Date(Date.UTC(z.year, z.month - 1, z.date + run.day - z.day + offset))
    return new Date(localToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour, minute, timeZone))
  })
}

/** The first run after `now`. */
export const nextWaiverRun = (run: WaiverRun, timeZone: string, now = new Date()): Date =>
  runsAround(run, timeZone, now).find(d => d > now)!

/** The latest run at or before `now`: claims made before it are due. */
export const lastWaiverRun = (run: WaiverRun, timeZone: string, now = new Date()): Date =>
  runsAround(run, timeZone, now).reverse().find(d => d <= now)!

/** One team in the claim order. */
export interface PriorityRow {
  teamId: string
  name: string
  wins: number
  losses: number
  draws: number
}

/** How the claim order follows this league's standings, in words. */
export const waiverOrderRule = (tiebreak: StandingsTiebreak): string =>
  `This league's standings upside down: ${tiebreak === 'record_game_diff_h2h'
    ? 'the worst record first, then the lower game difference, the worse head-to-head among tied teams and the lower KO difference'
    : 'the fewest league points first, then the lower KO difference and fewer wins'}. Teams still level go ${tiebreak === 'record_game_diff_h2h' ? 'by name, Z to A' : 'in the reverse of their order in the table'}.`

/** Points left after claiming `cost` and dropping `refund`. `ok` also allows a claim that costs nothing extra. */
export function claimBudget(budget: number, cost: number, refund: number): { net: number; after: number; ok: boolean } {
  const net = cost - refund
  return { net, after: budget - net, ok: net <= 0 || budget >= net }
}

/** A claim cannot take back the Pokemon it drops: an auction price paid above the list price would come back. */
export const canDrop = (pick: { pokemonId: string }, claimedPokemonId: string): boolean => pick.pokemonId !== claimedPokemonId

const NOTE = /^Drop (.+)\. Cost (\d+)\.$/

/** What a waiting claim drops and costs, for display only (the run prices it again). Kept in the claim's notes, which every database version has. */
export const claimNote = (dropName: string, cost: number) => `Drop ${dropName}. Cost ${cost}.`

export function readClaimNote(notes: string | null): { drop: string; cost: number } | null {
  const m = notes?.match(NOTE)
  return m ? { drop: m[1], cost: Number(m[2]) } : null
}

export interface QueuedClaim {
  id: string
  cost: number
  /** null = the Pokemon to drop has left the roster. */
  refund: number | null
  /** The roster Pokemon it gives up. It can leave only once. */
  dropId: string | null
}

export interface ClaimOutlook {
  net: number
  after: number
  ok: boolean
  /** An earlier claim drops the same Pokemon: this one can only go through when that one fails. */
  insteadOf?: string
}

/** The points left once these claims were tried in order, and which claim took each dropped Pokemon. */
function replay(budget: number, claims: QueuedClaim[]): { left: number; taken: Map<string, string> } {
  let left = budget
  const taken = new Map<string, string>()
  for (const c of claims) {
    if (c.refund === null || c.dropId === null || taken.has(c.dropId)) continue
    const r = claimBudget(left, c.cost, c.refund)
    if (!r.ok) continue
    left = r.after
    taken.set(c.dropId, c.id)
  }
  return { left, taken }
}

/**
 * Each waiting claim's points, in order, as if every earlier one it can afford goes through. A backup claim (same
 * drop as an earlier one) goes through only when that one fails, so it is worked out from the start without the
 * claims on that drop: others in between may then go through that could not before.
 */
export function pendingBudget(budget: number, claims: QueuedClaim[]): Map<string, ClaimOutlook> {
  return new Map(claims.map((c, i): [string, ClaimOutlook] => {
    const earlier = claims.slice(0, i)
    const { left, taken } = replay(budget, earlier)
    if (c.refund === null || c.dropId === null) return [c.id, { net: c.cost, after: left, ok: false }]
    const insteadOf = taken.get(c.dropId)
    if (!insteadOf) return [c.id, claimBudget(left, c.cost, c.refund)]
    return [c.id, { ...claimBudget(replay(budget, earlier.filter(e => e.dropId !== c.dropId)).left, c.cost, c.refund), insteadOf }]
  }))
}
