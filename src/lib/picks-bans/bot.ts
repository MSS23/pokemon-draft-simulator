/**
 * Practice bot for 1v1 Picks & Bans. Picks the best Pokemon for its own team
 * and bans the best one for the opponent's, scored like the mock draft bots
 * (BST with type and Mega penalties) with a little seeded jitter, so a series
 * replays identically from its seed.
 */
import { createRng, type MockPokemon } from '@/lib/mock-draft/engine'
import { scorePokemon } from '@/lib/mock-draft/bot-strategy'
import { availability, currentGame, currentTurn, lockouts, other, teamOf, type SeriesState } from './engine'

const JITTER = 0.1

/** The bot's Pokemon id for the current turn, or null when the draft is over or nothing is legal. */
export function chooseBotMove(state: SeriesState, pool: MockPokemon[]): string | null {
  const turn = currentTurn(state)
  if (!turn) return null
  const locked = lockouts(state)
  const options = pool.filter((p) => availability(state, p.id, locked).kind === 'available')
  if (!options.length) return null
  const byId = new Map(pool.map((p) => [p.id, p]))
  const forSeat = turn.phase === 'pick' ? turn.seat : other(turn.seat)
  const roster = teamOf(currentGame(state), forSeat).map((id) => byId.get(id)).filter((p): p is MockPokemon => !!p)
  const rng = createRng((state.seed ^ Math.imul(state.games.length * 64 + turn.index + 1, 0x9e3779b1)) >>> 0)
  let best = options[0]
  let bestScore = -Infinity
  for (const p of options) {
    const score = scorePokemon(p, roster) * (1 + (rng() * 2 - 1) * JITTER)
    if (score > bestScore) {
      best = p
      bestScore = score
    }
  }
  return best.id
}
