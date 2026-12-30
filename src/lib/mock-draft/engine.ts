/**
 * Mock draft engine: a full snake draft against bots, entirely in the browser.
 * Pure and deterministic given (config, pool, seed). Nothing touches the
 * database; the page persists the state in localStorage.
 *
 * Rules mirrored from the real draft:
 * - snake order (snakeOrderForTurn from src/utils/draft.ts)
 * - every Pokemon id can be drafted once per draft (UNIQUE (draft_id, pokemon_id));
 *   Megas and alternate forms are their own ids, exactly as in make_draft_pick
 * - points: a pick must leave enough budget to fill the remaining slots;
 *   tiered: exact slots per tier, no budget (checkDraftFeasibility semantics)
 *
 * One deliberate difference: the points reserve assumes the other teams take
 * the cheapest Pokemon first (worst case), so a mock can never strand a team.
 */
import { checkDraftFeasibility } from '@/lib/draft-feasibility'
import { DEFAULT_TIER_CONFIG, getPokemonTier } from '@/lib/tier-utils'
import { snakeOrderForTurn } from '@/utils/draft'
import { minimumFillBudget } from '@/lib/seo/format-content'
import type { TierDefinition } from '@/types'

export const MOCK_STATE_VERSION = 1

export type MockDraftType = 'points' | 'tiered'
export type BotDifficulty = 'easy' | 'normal'

export interface MockPokemon {
  id: string
  name: string
  types: string[]
  cost: number
  /** Base stat total; the bots' value signal. */
  bst: number
  /** Base Speed and abilities for the pool rows and filters; missing in saves from before they existed. */
  speed?: number
  abilities?: string[]
  /** Base Attack, Special Attack and bulk (HP + Def + SpD) for the role filter. */
  attack?: number
  specialAttack?: number
  bulk?: number
}

export interface MockDraftConfig {
  formatId: string
  draftType: MockDraftType
  teams: number
  rosterSize: number
  budget: number
  userSeat: number | 'random'
  seed: number
  difficulty?: BotDifficulty
  /** Seconds per user pick; 0 = off. UI only. */
  timerSeconds?: number
}

export interface MockTeam {
  /** 0-based seat; draft order = seat + 1. */
  seat: number
  name: string
  isUser: boolean
  picks: string[]
  budgetRemaining: number
}

export interface MockPick {
  pokemonId: string
  seat: number
  turn: number
}

export interface MockDraftState {
  version: typeof MOCK_STATE_VERSION
  config: Omit<MockDraftConfig, 'userSeat'> & { userSeat: number }
  pool: MockPokemon[]
  /** Tiered drafts only. */
  tiers: TierDefinition[] | null
  teams: MockTeam[]
  picks: MockPick[]
  /** 1-based; the turn being played. */
  currentTurn: number
  /** The user's queue, in priority order; drafted Pokemon leave it. */
  queue?: string[]
  /** The user's pick clock: when `turn` runs out (epoch ms). Only counts while `turn` is the current turn. */
  clock?: { turn: number; deadline: number }
}

export const MOCK_LIMITS = {
  teams: { min: 4, max: 12 },
  rosterSize: { min: 6, max: 12 },
  budget: { min: 10, max: 5000 },
} as const

/** mulberry32: small, fast, seedable. Returns floats in [0, 1). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Deterministic rng for one turn, so a resumed mock replays identically. */
export const rngForTurn = (state: MockDraftState): (() => number) =>
  createRng((state.config.seed ^ Math.imul(state.currentTurn, 0x9e3779b1)) >>> 0)

export const newSeed = (): number => Math.floor(Math.random() * 0xffffffff) >>> 0

const pointsCost = (cost: number) => Math.max(0, cost)

/**
 * Tiers sized to this pool. Distinct costs are grouped top-down into up to six
 * tiers (S..E) of at least `teams` Pokemon each (tied costs never split), then
 * slots go one per tier from the top and the rest from the cheapest tiers up,
 * never past a tier's supply / teams. So every roster can always fill.
 */
export function buildMockTiers(pool: MockPokemon[], teams: number, rosterSize: number): TierDefinition[] {
  const counts = new Map<number, number>()
  for (const p of pool) counts.set(p.cost, (counts.get(p.cost) ?? 0) + 1)
  const buckets = [...counts.entries()].sort((a, b) => b[0] - a[0])
  const lowest = buckets.length ? buckets[buckets.length - 1][0] : 0
  const maxTiers = DEFAULT_TIER_CONFIG.length

  let groups: Array<{ minCost: number; supply: number }> = []
  let acc = 0
  for (const [cost, count] of buckets) {
    acc += count
    if (acc >= teams && groups.length < maxTiers - 1) {
      groups.push({ minCost: cost, supply: acc })
      acc = 0
    }
  }
  if (acc > 0) {
    if (acc >= teams || groups.length === 0) groups.push({ minCost: lowest, supply: acc })
    else groups[groups.length - 1].supply += acc
  }
  const capacity = (g: { supply: number }) => Math.floor(g.supply / teams)
  if (groups.reduce((s, g) => s + capacity(g), 0) < rosterSize) groups = [{ minCost: lowest, supply: pool.length }]
  if (capacity(groups[0]) < rosterSize && groups.length === 1) {
    throw new Error(`This format has too few Pokemon for ${teams} teams x ${rosterSize} picks in a tiered draft. Lower teams or picks.`)
  }
  groups[groups.length - 1].minCost = Math.min(0, lowest)

  const slots = groups.map(() => 0)
  let left = rosterSize
  groups.forEach((g, i) => {
    if (left > 0 && capacity(g) > 0) { slots[i] = 1; left-- }
  })
  while (left > 0) {
    let added = false
    for (let i = groups.length - 1; i >= 0 && left > 0; i--) {
      if (slots[i] < capacity(groups[i])) { slots[i]++; left--; added = true }
    }
    if (!added) break
  }
  return groups.map((g, i) => ({ ...DEFAULT_TIER_CONFIG[i], minCost: g.minCost, cost: Math.max(0, g.minCost), slotsPerTeam: slots[i] }))
}

/** Seat on the clock, or null when the draft is complete. */
export function currentSeat(state: MockDraftState): number | null {
  if (isComplete(state)) return null
  const order = snakeOrderForTurn(state.currentTurn, state.teams.length)
  return order == null ? null : order - 1
}

export function isComplete(state: MockDraftState): boolean {
  return state.teams.every((t) => t.picks.length >= state.config.rosterSize)
}

export function createMockDraft(config: MockDraftConfig, pool: MockPokemon[]): MockDraftState {
  const { teams, rosterSize, budget, draftType } = config
  const inRange = (n: number, r: { min: number; max: number }) => Number.isInteger(n) && n >= r.min && n <= r.max
  if (!inRange(teams, MOCK_LIMITS.teams)) throw new Error(`Teams must be ${MOCK_LIMITS.teams.min}-${MOCK_LIMITS.teams.max}.`)
  if (!inRange(rosterSize, MOCK_LIMITS.rosterSize)) throw new Error(`Pokemon per team must be ${MOCK_LIMITS.rosterSize.min}-${MOCK_LIMITS.rosterSize.max}.`)
  if (draftType === 'points' && !inRange(budget, MOCK_LIMITS.budget)) throw new Error(`Budget must be ${MOCK_LIMITS.budget.min}-${MOCK_LIMITS.budget.max}.`)

  const seen = new Set<string>()
  const cleanPool = pool.filter((p) => {
    if (!p.id || seen.has(p.id) || !Number.isFinite(p.cost)) return false
    seen.add(p.id)
    return true
  })

  const tiers = draftType === 'tiered' ? buildMockTiers(cleanPool, teams, rosterSize) : null
  const feasibility = checkDraftFeasibility({
    draftType,
    maxTeams: teams,
    rosterSize,
    budgetPerTeam: budget,
    poolCosts: cleanPool.map((p) => p.cost),
    tiers: tiers ?? undefined,
  })
  if (!feasibility.ok) throw new Error(feasibility.issues[0].message)
  if (draftType === 'points') {
    const min = minimumMockBudget(cleanPool, teams, rosterSize)
    if (budget < min) throw new Error(`Each team needs at least ${min} points so every roster can fill against the bots. Raise the budget to ${min} or lower teams or picks.`)
  }

  const rng = createRng(config.seed)
  const userSeat = config.userSeat === 'random'
    ? Math.floor(rng() * teams)
    : Math.min(Math.max(0, Math.floor(config.userSeat)), teams - 1)

  let bot = 0
  return {
    version: MOCK_STATE_VERSION,
    config: { ...config, userSeat },
    pool: cleanPool,
    tiers,
    teams: Array.from({ length: teams }, (_, seat) => ({
      seat,
      name: seat === userSeat ? 'You' : `Bot ${++bot}`,
      isUser: seat === userSeat,
      picks: [],
      budgetRemaining: draftType === 'points' ? budget : 0,
    })),
    picks: [],
    currentTurn: 1,
  }
}

/** Worst-case budget: the last R of the teams x R cheapest Pokemon. */
export function minimumMockBudget(pool: MockPokemon[], teams: number, rosterSize: number): number {
  const min = minimumFillBudget(pool.map((p) => p.cost), teams, rosterSize)
  return Number.isFinite(min) ? min : 0 // too-small pools are rejected by checkDraftFeasibility
}

/** Pokemon `seat` may draft right now (ignores whose turn it is). */
export function legalPicks(state: MockDraftState, seat: number): MockPokemon[] {
  const team = state.teams[seat]
  const roster = state.config.rosterSize
  if (!team || team.picks.length >= roster) return []
  const drafted = new Set(state.picks.map((p) => p.pokemonId))
  const available = state.pool.filter((p) => !drafted.has(p.id))
  const byId = new Map(state.pool.map((p) => [p.id, p]))

  if (state.tiers) {
    const tiers = state.tiers
    const used = new Map<string, number>()
    for (const id of team.picks) {
      const tier = getPokemonTier(byId.get(id)?.cost ?? 0, tiers)
      if (tier) used.set(tier.name, (used.get(tier.name) ?? 0) + 1)
    }
    return available.filter((p) => {
      const tier = getPokemonTier(p.cost, tiers)
      return !!tier && (used.get(tier.name) ?? 0) < tier.slotsPerTeam
    })
  }

  // Points. After this pick the team has k = slotsLeft - 1 to fill, and the
  // other teams still take `others` Pokemon. Worst case they take the
  // cheapest, so the reserve is sorted[others .. others + k - 1] of what is
  // left once the candidate is gone.
  const k = roster - team.picks.length - 1
  const others = state.teams.reduce((s, t) => (t.seat === seat ? s : s + Math.max(0, roster - t.picks.length)), 0)
  const sorted = available.map((p) => ({ id: p.id, cost: pointsCost(p.cost) })).sort((a, b) => a.cost - b.cost)
  const prefix = [0]
  for (const p of sorted) prefix.push(prefix[prefix.length - 1] + p.cost)
  const sum = (from: number, to: number) => (to > sorted.length ? Infinity : prefix[to] - prefix[from]) // [from, to)
  const indexOf = new Map(sorted.map((p, i) => [p.id, i]))

  return available.filter((p) => {
    const cost = pointsCost(p.cost)
    if (cost > team.budgetRemaining) return false
    if (k === 0) return true
    const i = indexOf.get(p.id)!
    let reserve: number
    if (i < others) reserve = sum(others + 1, others + k + 1)
    else if (i < others + k) reserve = sum(others, others + k + 1) - cost
    else reserve = sum(others, others + k)
    return team.budgetRemaining - cost >= reserve
  })
}

/** Applies the pick for the seat on the clock. Throws on an illegal pick. */
export function applyPick(state: MockDraftState, pokemonId: string): MockDraftState {
  const seat = currentSeat(state)
  if (seat == null) throw new Error('The draft is complete.')
  const pokemon = legalPicks(state, seat).find((p) => p.id === pokemonId)
  if (!pokemon) throw new Error('That Pokemon cannot be drafted right now.')
  const teams = state.teams.map((t) =>
    t.seat === seat
      ? { ...t, picks: [...t.picks, pokemonId], budgetRemaining: state.tiers ? t.budgetRemaining : t.budgetRemaining - pointsCost(pokemon.cost) }
      : t,
  )
  return {
    ...state,
    teams,
    picks: [...state.picks, { pokemonId, seat, turn: state.currentTurn }],
    currentTurn: state.currentTurn + 1,
    ...(state.queue && { queue: state.queue.filter((id) => id !== pokemonId) }),
  }
}

/** Replays the first `count` picks on a fresh draft with the same config, pool and queue. */
function replay(state: MockDraftState, count: number): MockDraftState {
  let next: MockDraftState = { ...createMockDraft(state.config, state.pool), queue: state.queue }
  for (const pick of state.picks.slice(0, count)) next = applyPick(next, pick.pokemonId)
  return next
}

/**
 * Practice undo: back to just before the user's last pick, so the bot picks after it go too.
 * Bots are seeded per turn, so they answer the same way unless the user picks differently.
 * Null when the user has not picked yet.
 */
export function undoLastUserPick(state: MockDraftState): MockDraftState | null {
  const index = state.picks.map((p) => p.seat).lastIndexOf(state.config.userSeat)
  return index < 0 ? null : replay(state, index)
}

/** Turns until `seat` is on the clock (0 = now); null when it has no picks left. */
export function picksUntilSeat(state: MockDraftState, seat: number): number | null {
  const total = state.teams.length * state.config.rosterSize
  if ((state.teams[seat]?.picks.length ?? Infinity) >= state.config.rosterSize) return null
  for (let turn = state.currentTurn; turn <= total; turn++) {
    if (snakeOrderForTurn(turn, state.teams.length) === seat + 1) return turn - state.currentTurn
  }
  return null
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function isMockPokemon(v: unknown): v is MockPokemon {
  return isObject(v) && typeof v.id === 'string' && typeof v.name === 'string' &&
    Array.isArray(v.types) && v.types.every((t) => typeof t === 'string') &&
    typeof v.cost === 'number' && Number.isFinite(v.cost) && typeof v.bst === 'number'
}

/**
 * Rebuilds a mock from state read back from localStorage: the config and pool
 * are shape-checked, the draft is recreated with createMockDraft and every
 * saved pick is replayed through applyPick, so teams, budgets, turn and seat
 * always satisfy the engine's invariants. Null for anything malformed.
 */
export function restoreMockDraft(value: unknown): MockDraftState | null {
  try {
    if (!isObject(value) || value.version !== MOCK_STATE_VERSION || !isObject(value.config)) return null
    const c = value.config
    if (typeof c.formatId !== 'string' || (c.draftType !== 'points' && c.draftType !== 'tiered') ||
      typeof c.teams !== 'number' || typeof c.rosterSize !== 'number' || typeof c.budget !== 'number' ||
      typeof c.seed !== 'number' || typeof c.userSeat !== 'number' || !Number.isInteger(c.userSeat) ||
      c.userSeat < 0 || c.userSeat >= c.teams) return null
    if (!Array.isArray(value.pool) || !value.pool.every(isMockPokemon)) return null
    if (!Array.isArray(value.picks) || !value.picks.every((p) => isObject(p) && typeof p.pokemonId === 'string')) return null
    const config: MockDraftConfig = {
      formatId: c.formatId,
      draftType: c.draftType,
      teams: c.teams,
      rosterSize: c.rosterSize,
      budget: c.budget,
      userSeat: c.userSeat,
      seed: c.seed,
      difficulty: c.difficulty === 'easy' ? 'easy' : 'normal',
      timerSeconds: typeof c.timerSeconds === 'number' && c.timerSeconds >= 0 ? c.timerSeconds : 0,
    }
    const ids = new Set((value.pool as MockPokemon[]).map((p) => p.id))
    const queue = Array.isArray(value.queue) ? [...new Set(value.queue.filter((id): id is string => typeof id === 'string' && ids.has(id)))] : undefined
    let state: MockDraftState = { ...createMockDraft(config, value.pool), ...(queue && { queue }) }
    for (const pick of value.picks as Array<{ pokemonId: string }>) state = applyPick(state, pick.pokemonId)
    const { clock } = value
    return isObject(clock) && clock.turn === state.currentTurn && typeof clock.deadline === 'number'
      ? { ...state, clock: { turn: clock.turn, deadline: clock.deadline } }
      : state
  } catch {
    return null
  }
}
