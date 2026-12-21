'use client'

import { useState } from 'react'
import { usePrepState } from '@/components/prep/usePrepState'
import { EMPTY_NOTES, matchupNotesKey, sanitizeNotes, type MatchupNotes } from '@/lib/prep/matchup-doc'

export function useMatchupNotes(storeKey: string | null, myTeamId: string, opponentId: string) {
  const id = `${myTeamId}:${opponentId}`
  const key = matchupNotesKey(storeKey, myTeamId, opponentId)
  const [memory, setMemory] = useState<Record<string, MatchupNotes>>({})
  const [raw, setStored, sync] = usePrepState(key, EMPTY_NOTES)
  const notes = key ? sanitizeNotes(raw) : memory[id] ?? EMPTY_NOTES

  function update(patch: Partial<MatchupNotes>) {
    if (key) setStored(prev => ({ ...sanitizeNotes(prev), ...patch }))
    else setMemory(m => ({ ...m, [id]: { ...(m[id] ?? EMPTY_NOTES), ...patch } }))
  }

  function setMonNote(pickId: string, text: string) {
    update({ mons: { ...notes.mons, [pickId]: text } })
  }

  return { notes, sync, update, setMonNote }
}
