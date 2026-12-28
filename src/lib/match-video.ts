/**
 * YouTube links for match VODs. parseYouTubeUrl accepts watch?v=, youtu.be/,
 * /shorts/, /live/ and /embed/ links with t= / start= (90, 1m30s, 1:30).
 * Embeds use the privacy-enhanced youtube-nocookie.com host.
 */

const HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']
export const VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/
/** YouTube's longest upload is 12 hours, so no later start time is real. */
export const MAX_VIDEO_SECONDS = 12 * 3600

export interface YouTubeVideo { videoId: string; startSeconds?: number; url: string }

/** "90", "90s", "1m30s", "1h2m3s", "1:30", "1:02:03" -> seconds; null when unreadable or past 12 hours. */
export function parseTimestamp(raw: string | null | undefined): number | null {
  const seconds = readTimestamp(raw)
  return seconds !== null && seconds <= MAX_VIDEO_SECONDS ? seconds : null
}

/** A typed bookmark time: MM:SS or H:MM:SS only, so "12" is never guessed to mean seconds or minutes. */
export const parseClock = (raw: string): number | null => (raw.includes(':') ? parseTimestamp(raw) : null)

function readTimestamp(raw: string | null | undefined): number | null {
  const t = (raw ?? '').trim().toLowerCase()
  if (!t) return null
  if (/^\d+$/.test(t)) return Number(t)
  const hms = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/)
  if (hms && (hms[1] || hms[2] || hms[3])) return Number(hms[1] ?? 0) * 3600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0)
  const clock = t.match(/^(?:(\d+):)?(\d{1,2}):([0-5]\d)$/)
  if (clock && !(clock[1] && Number(clock[2]) > 59)) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
  return null
}

export function parseYouTubeUrl(raw: string | null | undefined): YouTubeVideo | null {
  const input = (raw ?? '').trim()
  if (!input) return null
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  const path = url.pathname.split('/').filter(Boolean)
  let id: string | null = null
  if (host === 'youtu.be') id = path[0] ?? null
  else if (HOSTS.includes(host)) {
    if (path[0] === 'watch') id = url.searchParams.get('v')
    else if (['shorts', 'live', 'embed', 'v'].includes(path[0] ?? '')) id = path[1] ?? null
  }
  if (!id || !VIDEO_ID.test(id)) return null
  const hashT = url.hash.match(/t=([^&]+)/)?.[1]
  const start = parseTimestamp(url.searchParams.get('t') ?? url.searchParams.get('start') ?? hashT)
  return { videoId: id, ...(start ? { startSeconds: start } : {}), url: watchUrl(id, start ?? undefined) }
}

/** Every video URL is built here from a checked id and whole seconds, never from the text a user pasted. */
function checked(videoId: string, seconds?: number): [string, number] {
  if (!VIDEO_ID.test(videoId)) throw new Error('Not a YouTube video id')
  return [videoId, Number.isInteger(seconds) && seconds! >= 0 && seconds! <= MAX_VIDEO_SECONDS ? seconds! : 0]
}

export function watchUrl(videoId: string, startSeconds?: number): string {
  const [id, t] = checked(videoId, startSeconds)
  return `https://youtu.be/${id}${t ? `?t=${t}s` : ''}`
}

/** `autoplay` is for a jump the viewer asked for (a bookmark tap). */
export function embedUrl(videoId: string, startSeconds?: number, autoplay = false): string {
  const [id, start] = checked(videoId, startSeconds)
  return `https://www.youtube-nocookie.com/embed/${id}${autoplay ? `?start=${start}&autoplay=1` : start ? `?start=${start}` : ''}`
}

export const thumbnailUrl = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`

/** "18:42" for a timestamp chip. */
export function formatTimestamp(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Canonical https://youtu.be/<id> link for a stored match video, or null. */
export function matchVideo(value?: string | null): string | null {
  const video = parseYouTubeUrl(value)
  return video ? watchUrl(video.videoId) : null
}
