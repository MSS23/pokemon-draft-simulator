'use client'

import { useCallback, useEffect, useState } from 'react'
import { EMPTY_NOTES, matchupNotesKey, parseNotes, type MatchupNotes } from '@/lib/prep/matchup-doc'

function readNotes(key: string): MatchupNotes {
  try {
    return parseNotes(window.localStorage.getItem(key))
  } catch {
    return EMPTY_NOTES // blocked storage
  }
}

/**
 * Private notes for one matchup (my team vs this opponent). localStorage only, under
 * matchupNotesKey(); a null storeKey keeps them in memory, still per matchup.
 * State is tagged with its key, so another opponent's notes are never shown or written here.
 */
export function useMatchupNotes(storeKey: string | null, myTeamId: string, opponentId: string) {
  const id = `${myTeamId}:${opponentId}`
  const key = matchupNotesKey(storeKey, myTeamId, opponentId)
  const [memory, setMemory] = useState<Record<string, MatchupNotes>>({})
  const [stored, setStored] = useState<{ key: string; notes: MatchupNotes } | null>(null)

  useEffect(() => {
    if (key) setStored({ key, notes: readNotes(key) })
  }, [key])

  const notes = key ? (stored?.key === key ? stored.notes : EMPTY_NOTES) : memory[id] ?? EMPTY_NOTES
  const loaded = !key || stored?.key === key

  const update = useCallback((patch: Partial<MatchupNotes>) => {
    const next = { ...notes, ...patch }
    if (!key) {
      setMemory(m => ({ ...m, [id]: next }))
      return
    }
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
    } catch { /* full or blocked storage: the notes still work for this visit */ }
    setStored({ key, notes: next })
  }, [notes, key, id])

  const setMonNote = useCallback((pickId: string, text: string) => update({ mons: { ...notes.mons, [pickId]: text } }), [update, notes.mons])

  return { notes, loaded, update, setMonNote }
}
