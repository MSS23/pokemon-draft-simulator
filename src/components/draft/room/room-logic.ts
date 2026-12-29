/**
 * Pure helpers for the live draft room (teams strip, board, pick feed,
 * spotlight search, type chart). No React here so every number is unit-tested.
 *
 * Turn numbers are the server's: picks.pick_order is drafts.current_turn at
 * pick time, so a turn with no pick in the past was skipped (or forfeited).
 */
import type { Pokemon } from '@/types'
import { teamIdForTurn, upcomingSnakeTurns } from '@/utils/draft'
import { getTypeEffectiveness, TYPE_CHART, type PokemonTypeName } from '@/utils/type-effectiveness'

export interface RoomTeam {
  id: string
  name: string
  userName?: string
  draftOrder: number
  picks: string[]
  pickCosts?: number[]
  /** picks.pick_order per pick (same order as picks). */
  pickTurns?: number[]
  /** picks.created_at per pick. */
  pickTimes?: string[]
  budgetRemaining: number
  logoUrl?: string | null
  penaltyPending?: boolean
}

export interface TurnContext<T extends RoomTeam = RoomTeam> {
  teams: T[]
  currentTurn: number
  currentTeamId: string
  maxPicks: number
  /** wishlist_then_skip drafts only (fetchMakeupQueue); null otherwise. */
  makeupQueue?: string[] | null
}

// ---------------------------------------------------------------- teams

export interface TeamSummary {
  slotsFilled: number
  rosterSize: number
  spent: number
  budgetLeft: number
}

export function teamSummary(team: RoomTeam, maxPicks: number): TeamSummary {
  const spent = (team.pickCosts ?? []).reduce((sum, c) => sum + (Number(c) || 0), 0)
  return { slotsFilled: team.picks.length, rosterSize: maxPicks, spent, budgetLeft: team.budgetRemaining }
}

/** Next `count` teams to pick after the one on the clock (make-up aware). */
export function nextUpTeams<T extends RoomTeam>(ctx: TurnContext<T>, count = 2): Array<{ team: T; pick: number }> {
  const sorted = [...ctx.teams].sort((a, b) => a.draftOrder - b.draftOrder)
  return upcomingSnakeTurns(sorted, ctx.currentTurn, ctx.currentTeamId, Math.max(ctx.maxPicks, 1), count, ctx.makeupQueue)
}

/**
 * Picks until the viewer is on the clock: 0 = on the clock now, 1 = next,
 * null = no pick left (roster full, queue used up) or no team.
 */
export function picksUntilTeam(ctx: TurnContext, teamId: string | null | undefined): number | null {
  if (!teamId) return null
  if (ctx.currentTeamId === teamId) return 0
  const horizon = ctx.teams.length * 2 + (ctx.makeupQueue?.length ?? 0) + 1
  const idx = nextUpTeams(ctx, horizon).findIndex(t => t.team.id === teamId)
  return idx < 0 ? null : idx + 1
}

// ---------------------------------------------------------------- board

export type CellState = 'picked' | 'current' | 'skipped' | 'upcoming'

export interface BoardCell {
  teamId: string
  turn: number
  state: CellState
  pokemonId?: string
  cost?: number
  /** The viewer's own future slot. */
  isViewerUpcoming: boolean
}

export interface BoardRow {
  key: string
  label: string
  /** Snake direction for regular rounds; null for make-up rows. */
  direction: 'forward' | 'reverse' | null
  makeup: boolean
  /** One per team in draft order; null where a team has no make-up turn in this row. */
  cells: Array<BoardCell | null>
}

interface PickRef { pokemonId: string; cost?: number; teamId: string; at?: string }

/** turn -> pick, from pickTurns. Falls back to roster index for picks without a turn. */
export function picksByTurn(teams: RoomTeam[], maxPicks: number): Map<number, PickRef> {
  const out = new Map<number, PickRef>()
  const sorted = [...teams].sort((a, b) => a.draftOrder - b.draftOrder)
  const T = sorted.length
  sorted.forEach(team => {
    team.picks.forEach((pokemonId, i) => {
      let turn = team.pickTurns?.[i]
      if (!turn || !Number.isFinite(turn)) {
        // Legacy shape: assume the i-th pick was the team's i-th regular turn.
        if (i >= maxPicks) return
        turn = i * T + (i % 2 === 0 ? team.draftOrder : T - team.draftOrder + 1)
      }
      out.set(turn, { pokemonId, cost: team.pickCosts?.[i], teamId: team.id, at: team.pickTimes?.[i] })
    })
  })
  return out
}

export function buildBoard({
  teams, maxPicks, currentTurn, makeupQueue, viewerTeamId, live, snake = true,
}: {
  teams: RoomTeam[]
  maxPicks: number
  currentTurn: number
  makeupQueue?: string[] | null
  viewerTeamId?: string | null
  /** drafting or paused: the current turn is "current" and earlier empty turns are "skipped". */
  live: boolean
  /** False for auctions: pick_order is purchase sequence, so picks go under the winning team by roster index. */
  snake?: boolean
}): BoardRow[] {
  const sorted = [...teams].sort((a, b) => a.draftOrder - b.draftOrder)
  const T = sorted.length
  if (T === 0) return []

  if (!snake) {
    const depth = Math.max(maxPicks, ...sorted.map(t => t.picks.length))
    return Array.from({ length: depth }, (_, r) => ({
      key: `r${r + 1}`,
      label: `R${r + 1}`,
      direction: null,
      makeup: false,
      cells: sorted.map(team => {
        const pokemonId = team.picks[r]
        return {
          teamId: team.id,
          turn: pokemonId ? (team.pickTurns?.[r] ?? 0) : 0,
          state: pokemonId ? 'picked' : 'upcoming',
          pokemonId,
          cost: pokemonId ? team.pickCosts?.[r] : undefined,
          isViewerUpcoming: false,
        } satisfies BoardCell
      }),
    }))
  }

  const byTurn = picksByTurn(sorted, maxPicks)
  const cellFor = (teamId: string, turn: number): BoardCell => {
    const pick = byTurn.get(turn)
    const state: CellState = pick ? 'picked'
      : live && turn === currentTurn ? 'current'
      : live && turn < currentTurn ? 'skipped'
      : 'upcoming'
    return {
      teamId, turn, state,
      pokemonId: pick?.pokemonId,
      cost: pick?.cost,
      isViewerUpcoming: !!viewerTeamId && teamId === viewerTeamId && (state === 'upcoming' || state === 'current'),
    }
  }

  // Without a make-up queue the server keeps snaking past teams x maxPicks
  // (modulo get_current_team_id), so show rows through the latest turn.
  const lastTurn = Math.max(live ? currentTurn : 0, 0, ...byTurn.keys())
  const rounds = makeupQueue == null ? Math.max(maxPicks, Math.ceil(lastTurn / T)) : maxPicks
  const rows: BoardRow[] = []
  for (let r = 0; r < rounds; r++) {
    rows.push({
      key: `r${r + 1}`,
      label: `R${r + 1}`,
      direction: r % 2 === 0 ? 'forward' : 'reverse',
      makeup: false,
      cells: sorted.map(team => {
        const pos = team.draftOrder - 1
        const turn = r * T + (r % 2 === 0 ? pos + 1 : T - pos)
        return cellFor(team.id, turn)
      }),
    })
  }

  if (makeupQueue?.length) {
    const regular = T * maxPicks
    const perTeam = new Map<string, number[]>()
    makeupQueue.forEach((teamId, i) => {
      perTeam.set(teamId, [...(perTeam.get(teamId) ?? []), regular + i + 1])
    })
    const depth = Math.max(...[...perTeam.values()].map(v => v.length))
    for (let k = 0; k < depth; k++) {
      rows.push({
        key: `m${k + 1}`,
        label: `M${k + 1}`,
        direction: null,
        makeup: true,
        cells: sorted.map(team => {
          const turn = perTeam.get(team.id)?.[k]
          return turn ? cellFor(team.id, turn) : null
        }),
      })
    }
  }
  return rows
}

// ---------------------------------------------------------------- feed

export interface FeedEntry {
  key: string
  kind: 'pick' | 'skip'
  turn: number
  teamId: string
  teamName: string
  /** "3.07" for regular turns, "M2" for make-up turns. */
  slotLabel: string
  pokemonId?: string
  cost?: number
  at?: string
  /** Skip in a wishlist_then_skip draft: the team gets a make-up pick later. */
  makeupLater?: boolean
}

export function turnSlotLabel(turn: number, teamCount: number, maxPicks: number, makeupRounds = true): string {
  const regular = teamCount * maxPicks
  if (makeupRounds && turn > regular) return `M${turn - regular}`
  const round = Math.floor((turn - 1) / teamCount) + 1
  const pick = ((turn - 1) % teamCount) + 1
  return `${round}.${String(pick).padStart(2, '0')}`
}

export function buildFeed({
  teams, maxPicks, currentTurn, makeupQueue, timeoutAction, live,
}: {
  teams: RoomTeam[]
  maxPicks: number
  currentTurn: number
  makeupQueue?: string[] | null
  timeoutAction?: string | null
  live: boolean
}): FeedEntry[] {
  const T = teams.length
  if (T === 0) return []
  const byTurn = picksByTurn(teams, maxPicks)
  const nameOf = new Map(teams.map(t => [t.id, t.name]))
  const queue = timeoutAction === 'wishlist_then_skip' ? (makeupQueue ?? []) : null
  const regular = T * maxPicks
  const lastTurn = Math.max(live ? currentTurn - 1 : 0, ...byTurn.keys())
  const out: FeedEntry[] = []
  for (let turn = lastTurn; turn >= 1; turn--) {
    const pick = byTurn.get(turn)
    if (pick) {
      out.push({
        key: `p${turn}`, kind: 'pick', turn, teamId: pick.teamId, teamName: nameOf.get(pick.teamId) ?? 'Team',
        slotLabel: turnSlotLabel(turn, T, maxPicks, queue !== null), pokemonId: pick.pokemonId, cost: pick.cost, at: pick.at,
      })
      continue
    }
    if (!live || turn >= currentTurn) continue
    const teamId = teamIdForTurn({ turn, teams, maxPicks, makeupQueue: queue })
    if (!teamId) continue
    out.push({
      key: `s${turn}`, kind: 'skip', turn, teamId, teamName: nameOf.get(teamId) ?? 'Team',
      slotLabel: turnSlotLabel(turn, T, maxPicks, queue !== null),
      makeupLater: queue !== null && turn <= regular,
    })
  }
  return out
}

// ---------------------------------------------------------------- pool

/** Megas and alternate forms are PokeAPI ids above 10000 (separate draft entries). */
export function isAltForm(p: Pick<Pokemon, 'id'>): boolean {
  return Number(p.id) > 10000
}

export function formBadge(p: Pick<Pokemon, 'id' | 'name'>): 'Mega' | 'Form' | null {
  if (!isAltForm(p)) return null
  return /(^|[\s-])mega([\s-]|$)/i.test(p.name) ? 'Mega' : 'Form'
}

// NFD splits accents off; the [^a-z0-9] pass then drops them ("Flabébé" -> "flabebe").
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '')

function matchCostToken(token: string, cost: number): boolean | null {
  const t = token.replace(/^(cost|pts|price):/, '')
  let m = /^(\d+)-(\d+)$/.exec(t)
  if (m) return cost >= Number(m[1]) && cost <= Number(m[2])
  m = /^(<=|>=|<|>|=)(\d+)$/.exec(t)
  if (m) {
    const n = Number(m[2])
    return m[1] === '<=' ? cost <= n : m[1] === '>=' ? cost >= n : m[1] === '<' ? cost < n : m[1] === '>' ? cost > n : cost === n
  }
  if (/^\d+$/.test(t)) return cost === Number(t)
  return null
}

/**
 * Spotlight: every whitespace-separated token must hit the name, a type,
 * an ability or the cost. Cost tokens: "12", "<=10", ">15", "10-20", "cost:8".
 */
export function spotlightMatch(p: Pokemon, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  return tokens.every(token => {
    if (/^#\d+$/.test(token)) return p.id === token.slice(1)
    const costHit = matchCostToken(token, p.cost)
    if (costHit !== null) return costHit
    const n = norm(token)
    if (!n) return true
    if (norm(p.name).includes(n)) return true
    if (p.types?.some(t => t.name.toLowerCase().startsWith(token))) return true
    if (p.abilities?.some(a => norm(a).includes(n))) return true
    if (p.moves?.some(m => norm(m.name).includes(n))) return true
    return false
  })
}

export interface PoolFilters {
  query: string
  type: string | null
  minCost: number | null
  maxCost: number | null
  forms: 'all' | 'only' | 'hide'
  affordableOnly: boolean
  hideDrafted: boolean
  /** Showdown move id ("fakeout", "uturn"): only Pokemon that learn it. */
  learns: string | null
}

export const DEFAULT_POOL_FILTERS: PoolFilters = {
  query: '', type: null, minCost: null, maxCost: null, forms: 'all', affordableOnly: false, hideDrafted: false, learns: null,
}

export function filterPool(
  pool: Pokemon[],
  f: PoolFilters,
  ctx: {
    maxAffordableCost?: number | null
    /** Within maxAffordableCost, but the pick would leave the roster unfillable (unsafeFormes). */
    unsafeIds?: ReadonlySet<string>
    draftedIds?: ReadonlySet<string>
    /** Move ids a Pokemon learns (prep data); undefined = unknown, excluded while "learns" is on. */
    learnsetFor?: (p: Pokemon) => readonly string[] | undefined
  }
): Pokemon[] {
  return pool.filter(p => {
    if (f.hideDrafted && ctx.draftedIds?.has(p.id)) return false
    if (f.learns && !ctx.learnsetFor?.(p)?.includes(f.learns)) return false
    if (f.type && !p.types.some(t => t.name.toLowerCase() === f.type)) return false
    if (f.minCost != null && p.cost < f.minCost) return false
    if (f.maxCost != null && p.cost > f.maxCost) return false
    if (f.forms === 'only' && !isAltForm(p)) return false
    if (f.forms === 'hide' && isAltForm(p)) return false
    if (f.affordableOnly && ctx.maxAffordableCost != null && (p.cost > ctx.maxAffordableCost || ctx.unsafeIds?.has(p.id))) return false
    return spotlightMatch(p, f.query)
  })
}

// ---------------------------------------------------------------- type chart

export const ATTACK_TYPES = Object.keys(TYPE_CHART) as PokemonTypeName[]

export interface TypeChartRow {
  type: PokemonTypeName
  weak: number
  resist: number
  immune: number
}

/** Per attacking type: how many roster members take >1x, <1x (not 0) and 0x. */
export function teamTypeChart(roster: Array<Pick<Pokemon, 'types'>>): TypeChartRow[] {
  return ATTACK_TYPES.map(type => {
    let weak = 0, resist = 0, immune = 0
    roster.forEach(p => {
      const defending = (p.types ?? []).map(t => t.name.toLowerCase()).filter((t): t is PokemonTypeName => t in TYPE_CHART)
      if (defending.length === 0) return
      const mult = getTypeEffectiveness(type, defending)
      if (mult === 0) immune++
      else if (mult > 1) weak++
      else if (mult < 1) resist++
    })
    return { type, weak, resist, immune }
  })
}

// ---------------------------------------------------------------- clock copy

/** "08:00 London" for the night-pause banner (time in the draft's quiet-hours zone). */
export function formatQuietResume(resumesAtIso: string, timeZone?: string | null): string {
  const d = new Date(resumesAtIso)
  if (Number.isNaN(d.getTime())) return ''
  let time: string
  try {
    time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: timeZone || undefined }).format(d)
  } catch {
    time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  }
  const city = timeZone ? timeZone.split('/').pop()!.replace(/_/g, ' ') : ''
  return city ? `${time} ${city}` : time
}

/** "2 h", "90 min", "45 s" for the penalty badge. */
export function formatLimit(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600} h`
  if (seconds >= 3600) return `${(seconds / 3600).toFixed(1).replace(/\.0$/, '')} h`
  if (seconds >= 60) return `${Math.round(seconds / 60)} min`
  return `${seconds} s`
}

/** Clock tone: last 10 minutes of a long timer, or the old 30/10/5 s steps of a short one. */
export function clockUrgency(remaining: number, limit: number): 'calm' | 'warn' | 'urgent' | 'critical' {
  if (limit <= 0) return 'calm'
  if (limit > 600) {
    if (remaining <= 60) return 'critical'
    if (remaining <= 600) return 'urgent'
    return 'calm'
  }
  if (remaining <= 5) return 'critical'
  if (remaining <= 10) return 'urgent'
  if (remaining <= 30 || remaining / limit < 0.4) return 'warn'
  return 'calm'
}

/**
 * Team row on the clock, as get_current_team_id: snake order, then the
 * make-up queue after teams x picks in wishlist_then_skip drafts. For pages
 * that hold raw DB rows (broadcast); pass the fetchMakeupQueue result.
 */
export function teamOnClock<T extends { id: string; draft_order: number }>(
  teams: T[],
  turn: number,
  settings: unknown,
  makeupQueue: string[] | null,
): T | null {
  const s = (settings && typeof settings === 'object' ? settings : {}) as Record<string, unknown>
  const teamId = teamIdForTurn({
    turn,
    teams: teams.map(t => ({ id: t.id, draftOrder: t.draft_order })),
    maxPicks: Number(s.pokemonPerTeam ?? s.maxPokemonPerTeam ?? 6),
    makeupQueue: s.timeoutAction === 'wishlist_then_skip' ? (makeupQueue ?? []) : null,
  })
  return teams.find(t => t.id === teamId) ?? null
}
