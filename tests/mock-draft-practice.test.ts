import { describe, expect, it } from 'vitest'
import {
  applyPick, createMockDraft, currentSeat, legalPicks, picksUntilSeat, restoreMockDraft, undoLastUserPick,
  type MockDraftConfig, type MockDraftState, type MockPokemon,
} from '@/lib/mock-draft/engine'

const pool: MockPokemon[] = Array.from({ length: 60 }, (_, i) => ({
  id: String(i + 1), name: `Mon${i + 1}`, types: ['fire'], cost: [4, 7, 10][i % 3], bst: 300 + i,
}))
const config: MockDraftConfig = { formatId: 'x', draftType: 'points', teams: 4, rosterSize: 6, budget: 100, userSeat: 1, seed: 3 }
const playTo = (turn: number) => {
  let s = createMockDraft(config, pool)
  while (s.currentTurn < turn) s = applyPick(s, legalPicks(s, currentSeat(s)!)[0].id)
  return s
}

describe('mock draft practice tools', () => {
  it('undo rewinds to just before the user pick, removing the bot picks after it', () => {
    const s = playTo(5) // turns 1-4 done; the user (seat 1) picked turn 2
    const undone = undoLastUserPick(s)!
    expect(undone.currentTurn).toBe(2)
    expect(undone.picks).toEqual(s.picks.slice(0, 1))
    expect(undone.teams[1].budgetRemaining).toBe(100)
    expect(undoLastUserPick(playTo(2))).toBeNull()
  })

  it('counts picks until the user is on the clock in snake order', () => {
    expect(picksUntilSeat(playTo(1), 1)).toBe(1)
    expect(picksUntilSeat(playTo(2), 1)).toBe(0)
    expect(picksUntilSeat(playTo(3), 1)).toBe(4) // turns 3, 4, 5 (seat 3), 6 (seat 2), then 7 is seat 1
  })

  it('keeps the queue in order, drops drafted Pokemon and survives a reload', () => {
    let s: MockDraftState = { ...createMockDraft(config, pool), queue: ['9', '1', '5'] }
    s = applyPick(s, '1')
    expect(s.queue).toEqual(['9', '5'])
    const restored = restoreMockDraft(JSON.parse(JSON.stringify({ ...s, queue: [...s.queue!, 'missing', '9'] })))!
    expect(restored.queue).toEqual(['9', '5'])
    expect(restored.picks.map((p) => p.pokemonId)).toEqual(['1'])
  })
})
