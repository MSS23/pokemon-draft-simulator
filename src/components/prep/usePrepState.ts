'use client'

import { useEffect, useState, type SetStateAction } from 'react'
import { createSync } from './privateSync'

export function usePrepState<T>(key: string | null, initial: T) {
  const [, update] = useState(0)
  const create = () => {
    const sync = createSync(key, { value: initial }, () => update(n => n + 1), {
      endpoint: '/api/user/prep',
      migrate: value => ({ value: value as T }),
      guest: book => book.value,
    })
    const set = (next: SetStateAction<T>) => {
      const { book, save } = sync.read()
      const value = typeof next === 'function' ? (next as (prev: T) => T)(book.value) : next
      save({ value })
    }
    return { key, sync, set }
  }
  const [state, setState] = useState(create)
  // Never expose a previous account or opponent's snapshot during a key change.
  if (state.key !== key) setState(create())
  useEffect(() => state.sync.mount(), [state])
  const { book, cached, status, resolve, retry } = state.sync.read()
  return [book.value, state.set, { cached, status, resolve, retry }] as const
}

/**
 * The team page's Pokepaste import, kept where league Matchup Prep reads pasted sets
 * (`prep:<league>:<user>:sets:<team>`). Null unless the viewer owns the team: nothing is read or written.
 */
export const ownerSetsKey = (leagueId: string, teamId: string, ownerUserId: string | null | undefined): string | null =>
  ownerUserId ? `prep:${leagueId}:${ownerUserId}:sets:${teamId}` : null
