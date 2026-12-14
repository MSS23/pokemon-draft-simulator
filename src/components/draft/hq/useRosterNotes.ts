import { useCallback, useMemo } from 'react'
import { useStoredState } from '@/hooks/useStoredState'

export interface RosterNote {
  /** Free text: set ideas, items, reminders. */
  text?: string
  /** The ability the coach expects; feeds the defence matrix. */
  ability?: string
}

const EMPTY: Record<string, RosterNote> = {}

/**
 * Per-Pokemon notes for one team in one draft, keyed by Pokemon id.
 * localStorage only (key "teamhq:<draftId>:<teamId>"): private to this browser, never sent to the server.
 */
export function useRosterNotes(notesKey: string | null) {
  const [notes, setNotes] = useStoredState<Record<string, RosterNote>>(notesKey, EMPTY)
  const setNote = useCallback((pokemonId: string, patch: RosterNote) => {
    setNotes(prev => ({ ...prev, [pokemonId]: { ...prev[pokemonId], ...patch } }))
  }, [setNotes])
  return { notes: notesKey ? notes : EMPTY, setNote }
}

/** Pokemon.name -> expected ability, for defenceMatrix(roster, overrides). */
export function useAbilityOverrides(roster: Array<{ id: string; name: string }>, notes: Record<string, RosterNote>) {
  return useMemo(() => {
    const out: Record<string, string> = {}
    for (const p of roster) {
      const ability = notes[p.id]?.ability
      if (ability) out[p.name] = ability
    }
    return out
  }, [roster, notes])
}
