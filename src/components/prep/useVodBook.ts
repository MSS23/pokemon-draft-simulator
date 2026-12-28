'use client'

import { useMemo } from 'react'
import { addMark, readVodBook, removeMark, type VodBook, type VodMark } from '@/lib/prep/vod-bookmarks'
import { usePrepState } from './usePrepState'

/** My private bookmarks on one match's videos (`vodKey`). One instance per match on screen: hand it down. */
export function useVodBook(key: string | null) {
  const [raw, setRaw, sync] = usePrepState<unknown>(key, null)
  const book = useMemo(() => readVodBook(raw), [raw])
  const change = (fn: (book: VodBook) => VodBook) => setRaw((prev: unknown) => fn(readVodBook(prev)))
  return {
    book,
    sync,
    add: (videoId: string, mark: VodMark) => change(b => addMark(b, videoId, mark)),
    remove: (videoId: string, mark: VodMark) => change(b => removeMark(b, videoId, mark)),
  }
}

export type VodBookState = ReturnType<typeof useVodBook>
