/**
 * My private bookmarks on a match's videos: a time and a short note per moment. Stored per account
 * and match in private prep (`prep:<match's league>:<account>:vod:<matchId>`), never in the match report. Pure.
 */
import { MAX_VIDEO_SECONDS, VIDEO_ID } from '@/lib/match-video'
import { oneLine } from '@/lib/one-line'

export const VOD_LIMITS = { videos: 10, marks: 50, note: 140 } as const

export interface VodMark { at: number; note: string }
export interface VodBook { v: 1; videos: Record<string, VodMark[]> }

export const EMPTY_VODS: VodBook = { v: 1, videos: {} }

/**
 * `account` and the match's own league, never the league of the page it is opened from, so a bookmark is the
 * same one on the match report and in another league's prep. Null (nothing stored) without an account.
 */
export const vodKey = (account: string | null | undefined, leagueId: string | undefined, matchId: string) =>
  (account && leagueId ? `prep:${leagueId}:${account}:vod:${matchId}` : null)

/** The account in a league prep key (`prep:<league>:<account>`); null when signed out. */
export function accountOf(storeKey: string | null): string | null {
  const account = /^prep:[^:]+:(.+)$/.exec(storeKey ?? '')?.[1]
  return account && account !== 'guest' ? account : null
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
export const isVideoTime = (at: unknown): at is number => Number.isInteger(at) && (at as number) >= 0 && (at as number) <= MAX_VIDEO_SECONDS

/** Stored data as a clean book: unknown videos and times out, notes one line, in time order, no exact repeats. */
export function readVodBook(raw: unknown): VodBook {
  if (!isObj(raw) || !isObj(raw.videos)) return EMPTY_VODS
  const videos: VodBook['videos'] = {}
  for (const [id, list] of Object.entries(raw.videos)) {
    if (Object.keys(videos).length >= VOD_LIMITS.videos) break
    if (!VIDEO_ID.test(id) || !Array.isArray(list)) continue
    const marks: VodMark[] = []
    for (const m of list) {
      if (!isObj(m) || !isVideoTime(m.at)) continue
      const mark = { at: m.at, note: oneLine(m.note, VOD_LIMITS.note).trim() }
      if (!marks.some(x => x.at === mark.at && x.note === mark.note)) marks.push(mark)
    }
    if (marks.length) videos[id] = marks.slice(0, VOD_LIMITS.marks).sort((a, b) => a.at - b.at)
  }
  return { v: 1, videos }
}

const withMarks = (book: VodBook, videoId: string, marks: VodMark[]) => readVodBook({ v: 1, videos: { ...book.videos, [videoId]: marks } })

export const addMark = (book: VodBook, videoId: string, mark: VodMark) => withMarks(book, videoId, [...(book.videos[videoId] ?? []), mark])
export const removeMark = (book: VodBook, videoId: string, mark: VodMark) =>
  withMarks(book, videoId, (book.videos[videoId] ?? []).filter(m => m.at !== mark.at || m.note !== mark.note))
/** Why another bookmark cannot be kept, or null. */
export function vodFull(book: VodBook, videoId: string): string | null {
  if ((book.videos[videoId]?.length ?? 0) >= VOD_LIMITS.marks) return `This video already has ${VOD_LIMITS.marks} bookmarks. Remove one first.`
  if (!book.videos[videoId] && Object.keys(book.videos).length >= VOD_LIMITS.videos) return `This match already has bookmarks on ${VOD_LIMITS.videos} videos.`
  return null
}
