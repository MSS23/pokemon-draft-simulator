'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * useState kept in localStorage under `key`. Reads after mount (no hydration
 * mismatch) and again when the key changes; a null key keeps it in memory only.
 */
export function useStoredState<T>(key: string | null, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(initial)
  const loadedKey = useRef<string | null>(null)
  const initialRef = useRef(initial)

  useEffect(() => {
    if (!key) return
    let next = initialRef.current
    try {
      const raw = window.localStorage.getItem(key)
      if (raw !== null) next = JSON.parse(raw) as T
    } catch { /* unreadable or blocked storage: keep the default */ }
    setValue(next)
    loadedKey.current = key
  }, [key])

  useEffect(() => {
    if (!key || loadedKey.current !== key) return
    try {
      window.localStorage.setItem(key, JSON.stringify(value))
    } catch { /* full or blocked storage: the value still works for this visit */ }
  }, [key, value])

  return [value, setValue]
}
