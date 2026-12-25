export const PRACTICE_TEAMS = 8

export function initialPracticeSlot(value: string | null): string {
  const slot = Number(value)
  return Number.isInteger(slot) && slot >= 1 && slot <= PRACTICE_TEAMS ? String(slot) : 'random'
}
