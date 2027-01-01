import { DEFAULT_FORMAT } from '@/lib/formats'
import {
  createMockDraft, minimumMockBudget, newSeed,
  type BotDifficulty, type MockDraftConfig, type MockDraftState, type MockDraftType, type MockPokemon,
} from '@/lib/mock-draft/engine'
import { PRACTICE_TEAMS } from '@/lib/mock-draft/slot'
import { suggestedBudget } from '@/lib/seo/format-content'
import type { Pokemon } from '@/types'

// Starting a mock, shared by the page on the server (starter.ts) and the browser.

export const MOCK_DEFAULTS = {
  formatId: DEFAULT_FORMAT,
  draftType: 'points' as MockDraftType,
  teams: PRACTICE_TEAMS,
  rosterSize: 8,
  budget: 100,
  timerSeconds: 0,
  difficulty: 'normal' as BotDifficulty,
}

export interface SavedMock {
  setup: MockDraftConfig
  state: MockDraftState
  startedAt: number
  notice: string | null
  completedTracked: boolean
}

export const toMockPool = (pokemon: Pokemon[]): MockPokemon[] =>
  pokemon.map((p) => ({
    id: p.id, name: p.name, types: p.types.map((t) => t.name), cost: p.cost, bst: p.stats?.total ?? 0,
    ...(p.stats && {
      speed: p.stats.speed, attack: p.stats.attack, specialAttack: p.stats.specialAttack,
      bulk: p.stats.hp + p.stats.defense + p.stats.specialDefense,
    }),
    abilities: p.abilities ?? [],
  }))

/** Points drafts need enough budget for every roster to fill; raise it if not. */
function fitBudget(config: MockDraftConfig, pool: MockPokemon[]): { config: MockDraftConfig; notice: string | null } {
  if (config.draftType !== 'points') return { config, notice: null }
  const min = minimumMockBudget(pool, config.teams, config.rosterSize)
  if (config.budget >= min) return { config, notice: null }
  return {
    config: { ...config, budget: min },
    notice: `Budget raised from ${config.budget} to ${min} so every team can fill ${config.rosterSize} slots in this format.`,
  }
}

export function newMock(setup: MockDraftConfig, pool: MockPokemon[]): SavedMock {
  const { config, notice } = fitBudget(setup, pool)
  return { setup, state: createMockDraft(config, pool), startedAt: Date.now(), notice, completedTracked: false }
}

/** ?quick=1 and ?start=1: the default settings from seat `slot` (1 to 8). */
export function quickMock(pool: MockPokemon[], slot: string): SavedMock {
  const { teams, rosterSize } = MOCK_DEFAULTS
  const budget = suggestedBudget(pool.map((p) => p.cost), teams, rosterSize)
  return newMock({ ...MOCK_DEFAULTS, budget: budget ?? minimumMockBudget(pool, teams, rosterSize), userSeat: Number(slot) - 1, seed: newSeed() }, pool)
}
