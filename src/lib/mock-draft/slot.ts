/** Bump the suffix when the stored shape changes; old saves are then ignored. */
export const MOCK_STORAGE_KEY = 'mock-draft:v1'

export const PRACTICE_TEAMS = 8

export function initialPracticeSlot(value: string | null): string {
  const slot = Number(value)
  return Number.isInteger(slot) && slot >= 1 && slot <= PRACTICE_TEAMS ? String(slot) : 'random'
}
