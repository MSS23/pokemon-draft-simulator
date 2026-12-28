/**
 * Mock draft bots: take the highest-value legal Pokemon (legalPicks already
 * keeps the cheapest fill affordable), with penalties for a third Pokemon of
 * the same primary type and for a second Mega, plus random jitter.
 */
import { legalPicks, type BotDifficulty, type MockDraftState, type MockPokemon } from './engine'

export const BOT_JITTER: Record<BotDifficulty, number> = { normal: 0.1, easy: 0.3 }
const DUPLICATE_TYPE_PENALTY = 0.75
const SECOND_MEGA_PENALTY = 0.5

export const isMegaName = (name: string): boolean => /\bmega\b/i.test(name.replace(/[-_]/g, ' '))
export const isMegaStone = (item: string): boolean => /ite(?: [XYZ])?$/i.test(item) && !/^eviolite$/i.test(item)

/** Base value: BST, or cost when the pool has no stats. */
const baseValue = (p: MockPokemon): number => (p.bst > 0 ? p.bst : p.cost * 10)

export function scorePokemon(p: MockPokemon, roster: MockPokemon[]): number {
  let value = baseValue(p)
  const primary = p.types[0]
  if (primary && roster.filter((r) => r.types[0] === primary).length >= 2) value *= DUPLICATE_TYPE_PENALTY
  if (isMegaName(p.name) && roster.some((r) => isMegaName(r.name))) value *= SECOND_MEGA_PENALTY
  return value
}

/** The bot's pick for `seat`, or null when it has no legal pick. */
export function choosePick(
  state: MockDraftState,
  seat: number,
  rng: () => number,
  difficulty: BotDifficulty = 'normal',
): MockPokemon | null {
  const options = legalPicks(state, seat)
  if (options.length === 0) return null
  const byId = new Map(state.pool.map((p) => [p.id, p]))
  const roster = state.teams[seat].picks.map((id) => byId.get(id)).filter((p): p is MockPokemon => !!p)
  const jitter = BOT_JITTER[difficulty]
  let best: MockPokemon | null = null
  let bestScore = -Infinity
  for (const p of options) {
    const score = scorePokemon(p, roster) * (1 + (rng() * 2 - 1) * jitter)
    if (score > bestScore) {
      best = p
      bestScore = score
    }
  }
  return best
}
