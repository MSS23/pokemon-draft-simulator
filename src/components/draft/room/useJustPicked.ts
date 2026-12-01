'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

export const JUST_PICKED_MS = 8000

/**
 * Turns whose pick arrived while this room was open, for ~8 s. Pass null
 * until the first snapshot has loaded: the first non-null list is the
 * baseline, so picks already made (page load) are not highlighted.
 */
export function useJustPicked(pickTurns: number[] | null, ms = JUST_PICKED_MS): ReadonlySet<number> {
  const seenRef = useRef<Set<number> | null>(null)
  const [fresh, setFresh] = useState<ReadonlyMap<number, number>>(() => new Map())
  const key = pickTurns ? pickTurns.join(',') : null

  useEffect(() => {
    if (key === null) return
    const current = new Set(key ? key.split(',').map(Number) : [])
    const seen = seenRef.current
    seenRef.current = current
    if (!seen) return
    const added = [...current].filter(t => !seen.has(t))
    if (added.length === 0) return
    const expires = Date.now() + ms
    setFresh(prev => {
      const next = new Map(prev)
      added.forEach(t => next.set(t, expires))
      return next
    })
  }, [key, ms])

  useEffect(() => {
    if (fresh.size === 0) return
    const soonest = Math.min(...fresh.values())
    const id = setTimeout(() => {
      const now = Date.now()
      setFresh(prev => new Map([...prev].filter(([, until]) => until > now)))
    }, Math.max(0, soonest - Date.now()))
    return () => clearTimeout(id)
  }, [fresh])

  return useMemo(() => new Set(fresh.keys()), [fresh])
}
