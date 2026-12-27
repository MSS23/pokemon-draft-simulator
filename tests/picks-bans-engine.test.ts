import { describe, expect, it } from 'vitest'
import {
  applyAction, availability, createSeries, currentGame, currentTurn, gameStage, lockouts, restoreSeries,
  seriesScore, seriesWinner, teamOf, turnsUntilNextPick, turnTrack, VGC_STANDARD,
  type BestOf, type PbCommand, type Seat, type SeriesMode, type SeriesState,
} from '@/lib/picks-bans/engine'
import { chooseBotMove } from '@/lib/picks-bans/bot'
import { PB_FORMATS, showdownPaste } from '@/lib/picks-bans/catalog'
import type { MockPokemon } from '@/lib/mock-draft/engine'

const POOL_IDS = Array.from({ length: 120 }, (_, i) => String(i + 1))
const LEGAL = new Set(POOL_IDS)
const players: [{ name: string }, { name: string }] = [{ name: 'Kai' }, { name: 'Ash' }]

/** Even seed: Kai (seat 0) wins the coin flip; odd seed: Ash (seat 1). */
const series = (opts: { bestOf?: BestOf; mode?: SeriesMode; seed?: number } = {}) =>
  createSeries({ formatId: 'vgc-reg-md', bestOf: opts.bestOf ?? 3, mode: opts.mode ?? 'fearless', sequence: VGC_STANDARD }, players, opts.seed ?? 2)

function apply(state: SeriesState, cmd: PbCommand): SeriesState {
  const result = applyAction(state, cmd, LEGAL)
  if (!result.ok) throw new Error(`unexpected ${result.error}`)
  return result.state
}

const errorOf = (state: SeriesState, cmd: PbCommand) => {
  const result = applyAction(state, cmd, LEGAL)
  return result.ok ? null : result.error
}

/** Plays the rest of the current draft, each turn taking the lowest available id. */
function finishDraft(state: SeriesState): SeriesState {
  for (let turn = currentTurn(state); turn; turn = currentTurn(state)) {
    const id = POOL_IDS.find((p) => availability(state, p).kind === 'available')!
    state = apply(state, { type: turn.phase, seat: turn.seat, pokemonId: id })
  }
  return state
}

const decide = (state: SeriesState, winner: Seat) =>
  apply(apply(finishDraft(state), { type: 'reportWinner', seat: 0, winner }), { type: 'reportWinner', seat: 1, winner })

describe('turn order', () => {
  it('follows VGC standard from the first seat: alternating bans, 1-2-2-1-1-2 picks, then the second ban and pick phases', () => {
    // F = first seat, S = second seat, as written in the rule.
    const expected = 'bF bS bF bS bF bS pF pS pS pF pF pS bS bF bS bF bS bF pS pF pF pS pS pF'.split(' ')
    for (const seed of [2, 3]) {
      let state = series({ seed })
      const first = currentGame(state).firstSeat
      expect(first).toBe(seed % 2)
      const seen: string[] = []
      for (let turn = currentTurn(state); turn; turn = currentTurn(state)) {
        seen.push(`${turn.phase[0]}${turn.seat === first ? 'F' : 'S'}`)
        const id = POOL_IDS.find((p) => availability(state, p).kind === 'available')!
        state = apply(state, { type: turn.phase, seat: turn.seat, pokemonId: id })
      }
      expect(seen).toEqual(expected)
      expect(teamOf(currentGame(state), 0)).toHaveLength(6)
      expect(teamOf(currentGame(state), 1)).toHaveLength(6)
    }
  })

  it('lays out the track as four phases of six turns with the current turn marked', () => {
    const state = apply(series(), { type: 'ban', seat: 0, pokemonId: '9' })
    const track = turnTrack(state)
    expect(track.map((t) => t.phase)).toEqual(['ban', 'pick', 'ban', 'pick'])
    expect(track.every((t) => t.turns.length === 6)).toBe(true)
    expect(track[0].turns[0].action).toEqual({ seat: 0, kind: 'ban', pokemonId: '9' })
    expect(track.flatMap((t) => t.turns).filter((t) => t.current).map((t) => t.index)).toEqual([1])
  })

  it('counts turns until a seat next picks', () => {
    let state = series() // Kai first: his first pick is turn 7 (index 6), Ash's is index 7.
    expect(turnsUntilNextPick(state, 0)).toBe(6)
    expect(turnsUntilNextPick(state, 1)).toBe(7)
    for (let i = 0; i < 6; i++) state = apply(state, { type: 'ban', seat: (i % 2) as Seat, pokemonId: POOL_IDS[i] })
    expect(turnsUntilNextPick(state, 0)).toBe(0)
    state = apply(state, { type: 'pick', seat: 0, pokemonId: '50' })
    // Ash picks twice (indexes 7 and 8), then Kai at index 9.
    expect(turnsUntilNextPick(state, 1)).toBe(0)
    expect(turnsUntilNextPick(state, 0)).toBe(2)
    expect(turnsUntilNextPick(finishDraft(state), 0)).toBeNull()
  })
})

describe('rejections', () => {
  it('rejects out-of-turn, wrong-phase, off-pool and already used Pokemon without changing state', () => {
    let state = series()
    expect(errorOf(state, { type: 'ban', seat: 1, pokemonId: '1' })).toBe('not_your_turn')
    expect(errorOf(state, { type: 'pick', seat: 0, pokemonId: '1' })).toBe('wrong_phase')
    expect(errorOf(state, { type: 'ban', seat: 0, pokemonId: '9999' })).toBe('illegal_pokemon')
    state = apply(state, { type: 'ban', seat: 0, pokemonId: '1' })
    expect(errorOf(state, { type: 'ban', seat: 1, pokemonId: '1' })).toBe('taken')
    for (let i = 1; i < 6; i++) state = apply(state, { type: 'ban', seat: (i % 2) as Seat, pokemonId: String(10 + i) })
    expect(errorOf(state, { type: 'pick', seat: 0, pokemonId: '1' })).toBe('taken')
    state = apply(state, { type: 'pick', seat: 0, pokemonId: '2' })
    expect(errorOf(state, { type: 'pick', seat: 1, pokemonId: '2' })).toBe('taken')
    expect(availability(state, '2')).toEqual({ kind: 'picked', seat: 0 })
    expect(availability(state, '1')).toEqual({ kind: 'banned', seat: 0 })
  })

  it('rejects draft actions once the draft is complete', () => {
    const state = finishDraft(series())
    expect(errorOf(state, { type: 'pick', seat: 0, pokemonId: '100' })).toBe('draft_complete')
  })
})

describe('Fearless series', () => {
  it('locks every Pokemon picked in earlier games for both players, with game and player, but not bans', () => {
    let state = decide(series(), 0)
    const game1 = currentGame(state)
    state = apply(state, { type: 'nextGame', seat: 1 })
    const locked = lockouts(state)
    const picked = game1.actions.filter((a) => a.kind === 'pick')
    expect(locked.size).toBe(12)
    for (const a of picked) expect(locked.get(a.pokemonId)).toEqual({ game: 1, byName: players[a.seat].name })
    const banned = game1.actions.find((a) => a.kind === 'ban')!
    expect(locked.has(banned.pokemonId)).toBe(false)

    const kaiPick = picked.find((a) => a.seat === 0)!.pokemonId
    const turn = currentTurn(state)!
    expect(errorOf(state, { type: 'ban', seat: turn.seat, pokemonId: kaiPick })).toBe('locked_out')
    expect(availability(state, kaiPick)).toEqual({ kind: 'locked', game: 1, byName: 'Kai' })
    expect(errorOf(state, { type: 'ban', seat: turn.seat, pokemonId: banned.pokemonId })).toBeNull()

    state = decide(state, 1)
    const game2Picks = currentGame(state).actions.filter((a) => a.kind === 'pick')
    state = apply(state, { type: 'nextGame', seat: 0 })
    expect(lockouts(state).size).toBe(24)
    expect(lockouts(state).get(game2Picks[0].pokemonId)?.game).toBe(2)
  })

  it('standard mode locks nothing: a Pokemon picked in game 1 can be picked again in game 2', () => {
    let state = decide(series({ mode: 'standard' }), 0)
    const kaiPick = teamOf(currentGame(state), 0)[0]
    state = apply(state, { type: 'nextGame', seat: 0 })
    expect(lockouts(state).size).toBe(0)
    const turn = currentTurn(state)!
    expect(availability(state, kaiPick)).toEqual({ kind: 'available' })
    expect(errorOf(state, { type: 'ban', seat: turn.seat, pokemonId: kaiPick })).toBeNull()
  })

  it('starts the next game with the loser of the previous one', () => {
    let state = series({ seed: 2 }) // Kai first in game 1
    state = apply(decide(state, 1), { type: 'nextGame', seat: 1 }) // Kai lost: Kai first
    expect(currentGame(state).firstSeat).toBe(0)
    state = apply(decide(state, 0), { type: 'nextGame', seat: 0 }) // Ash lost: Ash first
    expect(currentGame(state).firstSeat).toBe(1)
    expect(currentTurn(state)!.seat).toBe(1)
  })
})

describe('winner reports', () => {
  it('records a winner only when both seats agree and waits on a disagreement', () => {
    let state = series()
    expect(errorOf(state, { type: 'reportWinner', seat: 0, winner: 0 })).toBe('draft_in_progress')
    expect(errorOf(state, { type: 'nextGame', seat: 0 })).toBe('draft_in_progress')
    state = finishDraft(state)
    expect(gameStage(state)).toBe('reporting')
    expect(errorOf(state, { type: 'nextGame', seat: 0 })).toBe('no_winner_yet')
    state = apply(state, { type: 'reportWinner', seat: 0, winner: 0 })
    state = apply(state, { type: 'reportWinner', seat: 1, winner: 1 })
    expect(currentGame(state).winner).toBeNull()
    expect(gameStage(state)).toBe('reporting')
    state = apply(state, { type: 'reportWinner', seat: 1, winner: 0 })
    expect(currentGame(state).winner).toBe(0)
    expect(seriesScore(state)).toEqual([1, 0])
    expect(errorOf(state, { type: 'reportWinner', seat: 0, winner: 1 })).toBe('already_decided')
  })
})

describe('series end', () => {
  it.each([
    [1, 1],
    [3, 2],
    [5, 3],
  ] as const)('Bo%i ends at %i wins and refuses more draft actions', (bestOf, wins) => {
    let state = series({ bestOf })
    for (let w = 1; w <= wins; w++) {
      state = decide(state, 1)
      if (w < wins) {
        expect(gameStage(state)).toBe('decided')
        expect(seriesWinner(state)).toBeNull()
        state = apply(state, { type: 'nextGame', seat: 0 })
      }
    }
    expect(seriesScore(state)).toEqual([0, wins])
    expect(seriesWinner(state)).toBe(1)
    expect(gameStage(state)).toBe('series_over')
    expect(errorOf(state, { type: 'pick', seat: 0, pokemonId: '119' })).toBe('series_over')
  })

  it('a rematch after the series starts a fresh series with no lockouts, the last loser first', () => {
    let state = decide(series({ bestOf: 3 }), 0)
    state = decide(apply(state, { type: 'nextGame', seat: 0 }), 0)
    expect(seriesWinner(state)).toBe(0)
    state = apply(state, { type: 'nextGame', seat: 1 })
    expect(state.games).toHaveLength(1)
    expect(seriesScore(state)).toEqual([0, 0])
    expect(lockouts(state).size).toBe(0)
    expect(currentGame(state).firstSeat).toBe(1)
  })
})

describe('restoreSeries', () => {
  it('round-trips a stored series mid-game and rejects tampered or malformed saves', () => {
    let state = apply(decide(series(), 1), { type: 'nextGame', seat: 0 })
    state = apply(state, { type: 'ban', seat: currentTurn(state)!.seat, pokemonId: '100' })
    const stored = JSON.parse(JSON.stringify(state))
    expect(restoreSeries(stored)).toEqual(state)

    const outOfTurn = JSON.parse(JSON.stringify(state))
    outOfTurn.games[1].actions[0].seat = 1 - outOfTurn.games[1].actions[0].seat
    expect(restoreSeries(outOfTurn)).toBeNull()
    const wrongFirst = JSON.parse(JSON.stringify(state))
    wrongFirst.games[1].firstSeat = 1 - wrongFirst.games[1].firstSeat
    expect(restoreSeries(wrongFirst)).toBeNull()
    expect(restoreSeries(null)).toBeNull()
    expect(restoreSeries({ ...stored, version: 2 })).toBeNull()
    expect(restoreSeries({ ...stored, config: { ...stored.config, bestOf: 4 } })).toBeNull()
  })
})

describe('practice bot', () => {
  const pool: MockPokemon[] = POOL_IDS.map((id, i) => ({
    id, name: `mon-${id}`, types: [['fire', 'water', 'grass', 'dragon'][i % 4]], cost: 10, bst: 300 + ((i * 37) % 300),
  }))

  it('always returns a legal id across a whole Fearless Bo5 and replays identically from the seed', () => {
    const run = (seed: number) => {
      let state = series({ bestOf: 5, seed })
      const moves: string[] = []
      while (seriesWinner(state) === null) {
        for (let turn = currentTurn(state); turn; turn = currentTurn(state)) {
          const id = chooseBotMove(state, pool)
          expect(id).not.toBeNull()
          moves.push(id!)
          state = apply(state, { type: turn.phase, seat: turn.seat, pokemonId: id! })
        }
        const winner = (state.games.length % 2) as Seat
        state = apply(apply(state, { type: 'reportWinner', seat: 0, winner }), { type: 'reportWinner', seat: 1, winner })
        if (seriesWinner(state) === null) state = apply(state, { type: 'nextGame', seat: 0 })
      }
      return moves
    }
    expect(run(7)).toEqual(run(7))
    expect(chooseBotMove(finishDraft(series()), pool)).toBeNull()
  })

  it('bans a clearly strongest Pokemon, and picks it once it is no longer banned', () => {
    // 700 beats any 500 even with the 10% jitter either way.
    const field = pool.map((p) => ({ ...p, types: [], bst: p.id === '42' ? 700 : 500 }))
    expect(chooseBotMove(series(), field)).toBe('42')
    let state = series()
    for (let i = 0; i < 6; i++) state = apply(state, { type: 'ban', seat: (i % 2) as Seat, pokemonId: String(i + 1) })
    expect(chooseBotMove(state, field)).toBe('42')
  })
})

describe('catalog', () => {
  it('offers only VGC and Champions regulations, Champions first', () => {
    expect(PB_FORMATS.length).toBeGreaterThan(4)
    expect(PB_FORMATS.every((f) => f.category === 'vgc')).toBe(true)
    expect(PB_FORMATS[0].id).toBe('vgc-reg-md')
  })

  it('exports species lines Showdown imports', () => {
    expect(showdownPaste(['Mr-Mime', 'kommo-o', 'Mimikyu-Disguised', 'Great-Tusk'])).toBe('Mr. Mime\n\nKommo-o\n\nMimikyu\n\nGreat Tusk\n')
  })
})
