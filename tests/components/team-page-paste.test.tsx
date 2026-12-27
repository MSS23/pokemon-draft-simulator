/**
 * League team page Pokepaste import: kept in the owner's private prep store, where league
 * Matchup Prep reads pasted sets, so it survives a reload and reaches Build. Nobody else gets a key.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { ownerSetsKey, usePrepState } from '@/components/prep/usePrepState'
import { parsePokePaste, type PokemonSet } from '@/lib/pokepaste-parser'

afterEach(() => { localStorage.clear(); vi.restoreAllMocks() })

describe('team page paste import', () => {
  it('uses the key league Matchup Prep reads: prep:<league>:<user> + :sets:<team>', () => {
    // /league/[id]/prep stores under `prep:${leagueId}:${userId}` and PrepWorkspace reads `${store}:sets:${teamId}`.
    expect(ownerSetsKey('l1', 't1', 'user_a')).toBe('prep:l1:user_a:sets:t1')
  })

  it("survives a reload for the team's owner", () => {
    const key = ownerSetsKey('l1', 't1', 'user_a')
    const sets = parsePokePaste('Incineroar @ Sitrus Berry\nAbility: Intimidate\n- Fake Out')
    const first = renderHook(() => usePrepState<PokemonSet[]>(key, []))
    act(() => first.result.current[1](sets))
    first.unmount()
    const reload = renderHook(() => usePrepState<PokemonSet[]>(key, []))
    expect(reload.result.current[0]).toEqual(sets)
  })

  it('gives a non-owner no key, so nothing is read or written', () => {
    expect(ownerSetsKey('l1', 't1', null)).toBeNull()
    expect(ownerSetsKey('l1', 't1', undefined)).toBeNull()
    const write = vi.spyOn(localStorage, 'setItem')
    const read = vi.spyOn(localStorage, 'getItem')
    const hook = renderHook(() => usePrepState<PokemonSet[]>(ownerSetsKey('l1', 't1', null), []))
    act(() => hook.result.current[1](parsePokePaste('Garchomp')))
    expect(write).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
  })
})
