/**
 * 1v1 VGC Picks & Bans: one pure reducer shared by practice mode (in the
 * browser, against a bot) and online rooms (in /api/pb, server-authoritative).
 * No React, no Supabase. The turn order is data (`TurnStep[]`), so another
 * preset is only another array.
 */

export type Seat = 0 | 1
export type Phase = 'ban' | 'pick'
export type BestOf = 1 | 3 | 5
export type SeriesMode = 'standard' | 'fearless'

/** One phase of the track. `order` is relative to the game's first seat: 0 = first, 1 = second. */
export interface TurnStep {
  phase: Phase
  order: Seat[]
}

/** Bans alternate, picks snake 1-2-2-1-1-2, then a second ban phase and the last picks: 6 bans and 6 Pokemon each. */
export const VGC_STANDARD: TurnStep[] = [
  { phase: 'ban', order: [0, 1, 0, 1, 0, 1] },
  { phase: 'pick', order: [0, 1, 1, 0, 0, 1] },
  { phase: 'ban', order: [1, 0, 1, 0, 1, 0] },
  { phase: 'pick', order: [1, 0, 0, 1, 1, 0] },
]

export interface SeriesConfig {
  formatId: string
  bestOf: BestOf
  mode: SeriesMode
  sequence: TurnStep[]
}

export interface PbPlayer {
  name: string
}

export interface DraftAction {
  seat: Seat
  kind: Phase
  pokemonId: string
}

export interface PbGame {
  firstSeat: Seat
  actions: DraftAction[]
  /** Who each seat says won; the game is decided when both agree. */
  reports: [Seat | null, Seat | null]
  winner: Seat | null
}

export interface SeriesState {
  version: 1
  seed: number
  config: SeriesConfig
  players: [PbPlayer, PbPlayer]
  games: PbGame[]
}

export type PbCommand =
  | { type: 'ban' | 'pick'; seat: Seat; pokemonId: string }
  | { type: 'reportWinner'; seat: Seat; winner: Seat }
  /** Next game of the series, or a fresh series (rematch) once the series is over. */
  | { type: 'nextGame'; seat: Seat }

export type PbError =
  | 'series_over'
  | 'draft_complete'
  | 'not_your_turn'
  | 'wrong_phase'
  | 'illegal_pokemon'
  | 'taken'
  | 'locked_out'
  | 'draft_in_progress'
  | 'already_decided'
  | 'no_winner_yet'

export type PbResult = { ok: true; state: SeriesState } | { ok: false; error: PbError }

export const PB_ERROR_TEXT: Record<PbError, string> = {
  series_over: 'The series is over.',
  draft_complete: 'This draft is already complete.',
  not_your_turn: "It's not your turn.",
  wrong_phase: 'That action is not allowed in this phase.',
  illegal_pokemon: 'That Pokémon is not in this regulation.',
  taken: 'That Pokémon is already banned or picked this game.',
  locked_out: 'That Pokémon was used earlier in this Fearless series.',
  draft_in_progress: 'Finish the draft first.',
  already_decided: 'This game already has a winner.',
  no_winner_yet: 'Report the winner of this game first.',
}

export const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0)
const seatOf = (rel: Seat, firstSeat: Seat): Seat => (rel === 0 ? firstSeat : other(firstSeat))
const newGame = (firstSeat: Seat): PbGame => ({ firstSeat, actions: [], reports: [null, null], winner: null })

/** Game 1's first seat is a coin flip from the seed; later games start with the previous game's loser. */
export function createSeries(config: SeriesConfig, players: [PbPlayer, PbPlayer], seed: number): SeriesState {
  const s = seed >>> 0
  return { version: 1, seed: s, config, players, games: [newGame((s & 1) as Seat)] }
}

export const currentGame = (state: SeriesState): PbGame => state.games[state.games.length - 1]
export const winsNeeded = (bestOf: BestOf): number => Math.floor(bestOf / 2) + 1

interface FlatTurn { phase: Phase; rel: Seat; stepIndex: number }
const flatTurns = (sequence: TurnStep[]): FlatTurn[] =>
  sequence.flatMap((step, stepIndex) => step.order.map((rel) => ({ phase: step.phase, rel, stepIndex })))

export const totalTurns = (sequence: TurnStep[]): number => sequence.reduce((n, step) => n + step.order.length, 0)

export interface TurnInfo {
  /** 0-based turn within the game. */
  index: number
  phase: Phase
  seat: Seat
  stepIndex: number
}

/** The turn being played in the current game, or null once its draft is complete. */
export function currentTurn(state: SeriesState): TurnInfo | null {
  const game = currentGame(state)
  const turn = flatTurns(state.config.sequence)[game.actions.length]
  return turn ? { index: game.actions.length, phase: turn.phase, seat: seatOf(turn.rel, game.firstSeat), stepIndex: turn.stepIndex } : null
}

export interface TrackTurn {
  index: number
  seat: Seat
  action: DraftAction | null
  current: boolean
}

/** The current game's full track, phase by phase, with each turn's seat and action. */
export function turnTrack(state: SeriesState): Array<{ phase: Phase; turns: TrackTurn[] }> {
  const game = currentGame(state)
  let index = 0
  return state.config.sequence.map((step) => ({
    phase: step.phase,
    turns: step.order.map((rel) => {
      const i = index++
      return { index: i, seat: seatOf(rel, game.firstSeat), action: game.actions[i] ?? null, current: i === game.actions.length }
    }),
  }))
}

/** Turns before `seat`'s next pick in the current game (0 = picking now), or null when it has no picks left. */
export function turnsUntilNextPick(state: SeriesState, seat: Seat): number | null {
  const game = currentGame(state)
  const turns = flatTurns(state.config.sequence)
  for (let i = game.actions.length; i < turns.length; i++) {
    if (turns[i].phase === 'pick' && seatOf(turns[i].rel, game.firstSeat) === seat) return i - game.actions.length
  }
  return null
}

export interface Lockout {
  /** 1-based game number. */
  game: number
  byName: string
}

/** Fearless: every Pokemon picked in an earlier game of the series. Bans never carry over. */
export function lockouts(state: SeriesState): Map<string, Lockout> {
  const locked = new Map<string, Lockout>()
  if (state.config.mode !== 'fearless') return locked
  state.games.slice(0, -1).forEach((game, i) => {
    for (const a of game.actions) {
      if (a.kind === 'pick' && !locked.has(a.pokemonId)) locked.set(a.pokemonId, { game: i + 1, byName: state.players[a.seat].name })
    }
  })
  return locked
}

export type Availability =
  | { kind: 'available' }
  | { kind: 'banned' | 'picked'; seat: Seat }
  | ({ kind: 'locked' } & Lockout)

/** Why a Pokemon can or cannot be banned or picked in the current game. */
export function availability(state: SeriesState, pokemonId: string, locked = lockouts(state)): Availability {
  const used = currentGame(state).actions.find((a) => a.pokemonId === pokemonId)
  if (used) return { kind: used.kind === 'ban' ? 'banned' : 'picked', seat: used.seat }
  const lock = locked.get(pokemonId)
  return lock ? { kind: 'locked', ...lock } : { kind: 'available' }
}

export const teamOf = (game: PbGame, seat: Seat): string[] =>
  game.actions.filter((a) => a.kind === 'pick' && a.seat === seat).map((a) => a.pokemonId)

export function seriesScore(state: SeriesState): [number, number] {
  const score: [number, number] = [0, 0]
  for (const game of state.games) if (game.winner !== null) score[game.winner]++
  return score
}

export function seriesWinner(state: SeriesState): Seat | null {
  const [a, b] = seriesScore(state)
  const need = winsNeeded(state.config.bestOf)
  return a >= need ? 0 : b >= need ? 1 : null
}

export type GameStage = 'drafting' | 'reporting' | 'decided' | 'series_over'

export function gameStage(state: SeriesState): GameStage {
  if (seriesWinner(state) !== null) return 'series_over'
  if (currentTurn(state)) return 'drafting'
  return currentGame(state).winner === null ? 'reporting' : 'decided'
}

const fail = (error: PbError): PbResult => ({ ok: false, error })
const withCurrentGame = (state: SeriesState, game: PbGame): SeriesState => ({ ...state, games: [...state.games.slice(0, -1), game] })

/** The only way series state changes. `legalIds` is the regulation's pool. */
export function applyAction(state: SeriesState, cmd: PbCommand, legalIds: ReadonlySet<string>): PbResult {
  const game = currentGame(state)
  const stage = gameStage(state)
  switch (cmd.type) {
    case 'ban':
    case 'pick': {
      if (stage === 'series_over') return fail('series_over')
      const turn = currentTurn(state)
      if (!turn) return fail('draft_complete')
      if (turn.seat !== cmd.seat) return fail('not_your_turn')
      if (turn.phase !== cmd.type) return fail('wrong_phase')
      if (!legalIds.has(cmd.pokemonId)) return fail('illegal_pokemon')
      const status = availability(state, cmd.pokemonId)
      if (status.kind === 'locked') return fail('locked_out')
      if (status.kind !== 'available') return fail('taken')
      const action: DraftAction = { seat: cmd.seat, kind: cmd.type, pokemonId: cmd.pokemonId }
      return { ok: true, state: withCurrentGame(state, { ...game, actions: [...game.actions, action] }) }
    }
    case 'reportWinner': {
      if (stage === 'drafting') return fail('draft_in_progress')
      if (game.winner !== null) return fail('already_decided')
      const reports: [Seat | null, Seat | null] = [...game.reports]
      reports[cmd.seat] = cmd.winner
      const winner = reports[0] !== null && reports[0] === reports[1] ? reports[0] : null
      return { ok: true, state: withCurrentGame(state, { ...game, reports, winner }) }
    }
    case 'nextGame': {
      if (game.winner === null) return fail(stage === 'drafting' ? 'draft_in_progress' : 'no_winner_yet')
      const next = newGame(other(game.winner))
      return { ok: true, state: { ...state, games: stage === 'series_over' ? [next] : [...state.games, next] } }
    }
  }
}

const isSeat = (v: unknown): v is Seat => v === 0 || v === 1
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A stored series (localStorage), rebuilt by replaying every action through applyAction; null when malformed. */
export function restoreSeries(raw: unknown): SeriesState | null {
  if (!isObject(raw) || raw.version !== 1 || typeof raw.seed !== 'number') return null
  const config = raw.config
  if (!isObject(config) || typeof config.formatId !== 'string' || ![1, 3, 5].includes(config.bestOf as number) ||
    (config.mode !== 'standard' && config.mode !== 'fearless') || !Array.isArray(config.sequence)) return null
  const sequence = config.sequence as unknown[]
  if (!sequence.length || !sequence.every((s) => isObject(s) && (s.phase === 'ban' || s.phase === 'pick') &&
    Array.isArray(s.order) && s.order.every(isSeat))) return null
  const players = raw.players
  if (!Array.isArray(players) || players.length !== 2 || !players.every((p) => isObject(p) && typeof p.name === 'string')) return null
  const games = raw.games
  if (!Array.isArray(games) || !games.length || !games.every((g) => isObject(g) && isSeat(g.firstSeat) && Array.isArray(g.actions) &&
    Array.isArray(g.reports) && g.reports.length === 2)) return null

  const typedGames = games as PbGame[]
  const ids = new Set(typedGames.flatMap((g) => g.actions.map((a) => (isObject(a) ? String(a.pokemonId) : ''))))
  const base = createSeries(
    { formatId: config.formatId, bestOf: config.bestOf as BestOf, mode: config.mode, sequence: sequence as TurnStep[] },
    [{ name: (players[0] as PbPlayer).name }, { name: (players[1] as PbPlayer).name }],
    raw.seed,
  )
  // Game 1's first seat is whatever was stored (a rematch starts with the last loser); later ones must follow the rule.
  let state: SeriesState = { ...base, games: [newGame(typedGames[0].firstSeat)] }
  const step = (cmd: PbCommand) => {
    const result = applyAction(state, cmd, ids)
    if (!result.ok) throw new Error(result.error)
    state = result.state
  }
  try {
    typedGames.forEach((game, i) => {
      if (i > 0) step({ type: 'nextGame', seat: 0 })
      if (currentGame(state).firstSeat !== game.firstSeat) throw new Error('first seat')
      for (const a of game.actions) {
        if (!isObject(a) || !isSeat(a.seat) || (a.kind !== 'ban' && a.kind !== 'pick')) throw new Error('action')
        step({ type: a.kind, seat: a.seat, pokemonId: String(a.pokemonId) })
      }
      game.reports.forEach((winner, seat) => {
        if (winner !== null) {
          if (!isSeat(winner)) throw new Error('report')
          step({ type: 'reportWinner', seat: seat as Seat, winner })
        }
      })
    })
  } catch {
    return null
  }
  return state
}
