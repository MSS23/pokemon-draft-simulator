'use client'

import { useMemo } from 'react'
import { addPin, patchPair, readThreatBook, removePin, threatsKey, type ThreatBook, type ThreatPair } from '@/lib/prep/threat-matrix'
import { usePrepState } from './usePrepState'

/** My private ratings, notes and pinned calcs on one matchup. One instance per workspace: hand it down. */
export function useThreatBook(storeKey: string | null, teamId?: string, opponentId?: string) {
  const [raw, setRaw, sync] = usePrepState<unknown>(threatsKey(storeKey, teamId, opponentId), null)
  const book = useMemo(() => readThreatBook(raw), [raw])
  const change = (fn: (book: ThreatBook) => ThreatBook) => setRaw((prev: unknown) => fn(readThreatBook(prev)))
  return {
    book,
    sync,
    patch: (key: string, patch: Partial<ThreatPair>) => change(b => patchPair(b, key, patch)),
    pin: (key: string, line: string) => change(b => addPin(b, key, line)),
    unpin: (key: string, line: string) => change(b => removePin(b, key, line)),
  }
}

export type ThreatBookState = ReturnType<typeof useThreatBook>
