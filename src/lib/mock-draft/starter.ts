import { createLogger } from '@/lib/logger'
import { pokemonFromIndex } from '@/lib/pokemon-api'
import { getServerFormatPool, loadIndex } from '@/lib/server-format-pool'
import type { MockPokemon } from '@/lib/mock-draft/engine'
import { MOCK_DEFAULTS, quickMock, toMockPool, type SavedMock } from '@/lib/mock-draft/quick'

let defaultPool: Promise<MockPokemon[]> | null = null

/** The pool `fetchPokemonForFormat` gives the browser, from the same files (server only). */
export function serverMockPool(): Promise<MockPokemon[]> {
  defaultPool ??= Promise.all([getServerFormatPool(MOCK_DEFAULTS.formatId), loadIndex()])
    .then(([{ entries }, index]) => toMockPool(
      entries.map(({ name, cost }) => pokemonFromIndex(index[name], cost)).sort((a, b) => Number(a.id) - Number(b.id)),
    ))
    .catch((error) => { defaultPool = null; throw error })
  return defaultPool
}

/** A mock that is ready to play in the server's HTML; null = the browser builds it, as it does for every other setting. */
export async function starterMock(slot: string): Promise<SavedMock | null> {
  try {
    return quickMock(await serverMockPool(), slot)
  } catch (error) {
    createLogger('mock-draft').error('Could not prepare a mock on the server:', error)
    return null
  }
}
