'use client'

import { useMemo } from 'react'
import { applySet, EMPTY_NOTE, noteIsEmpty, readScoutingBook, scoutingKey, undoSet, type AppliedSet, type AppliedSets, type ScoutNote } from '@/lib/prep/scouting-book'
import { usePrepState } from './usePrepState'

/** My private scouting book on one opponent. One instance per tab: hand it down, do not call it twice. */
export function useScoutingBook(storeKey: string | null, teamId?: string, opponentId?: string) {
  const [raw, setRaw, sync] = usePrepState<unknown>(scoutingKey(storeKey, teamId, opponentId), null)
  const book = useMemo(() => readScoutingBook(raw), [raw])
  const setNote = (pickId: string, patch: Partial<ScoutNote>) => setRaw((prev: unknown) => {
    const now = readScoutingBook(prev)
    const next = { ...(now.notes[pickId] ?? EMPTY_NOTE), ...patch }
    const notes = { ...now.notes, [pickId]: next }
    if (noteIsEmpty(next)) delete notes[pickId]
    return readScoutingBook({ ...now, notes })
  })
  const change = (fn: (applied: AppliedSets) => AppliedSets) => setRaw((prev: unknown) => {
    const now = readScoutingBook(prev)
    return readScoutingBook({ ...now, applied: fn(now.applied) })
  })
  const putInPrep = (pickId: string, set: AppliedSet) => change(applied => applySet(applied, pickId, set))
  const undo = (pickId: string) => change(applied => undoSet(applied, pickId))
  return { book, setNote, putInPrep, undo, sync }
}

export type ScoutingBookState = ReturnType<typeof useScoutingBook>
