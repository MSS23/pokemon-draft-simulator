import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useDraftActivity } from '@/hooks/useDraftActivity'
import type { Pokemon } from '@/types'

it('groups the activity drawer by actual turns across snake reversals and skips', () => {
  const teams = [
    { id: 'a', name: 'A', userName: 'A', picks: ['1', '4', '5'], pickTurns: [1, 4, 5] },
    { id: 'b', name: 'B', userName: 'B', picks: ['2', '6'], pickTurns: [2, 6] },
  ]
  const pokemon = ['1', '2', '4', '5', '6'].map(id => ({ id, name: id } as Pokemon))
  const { result } = renderHook(() => useDraftActivity({ teams, pokemon }))
  expect(result.current.sidebarActivities.map(p => [p.pickNumber, p.round])).toEqual([
    [6, 3], [5, 3], [4, 2], [2, 1], [1, 1],
  ])
})
