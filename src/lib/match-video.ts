/**
 * YouTube links for match VODs. parseYouTubeUrl accepts watch?v=, youtu.be/,
 * /shorts/, /live/ and /embed/ links with t= / start= (90, 1m30s, 1:30).
 * Embeds use the privacy-enhanced youtube-nocookie.com host.
 */

const HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']
const VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/

export interface YouTubeVideo { videoId: string; startSeconds?: number; url: string }

/** "90", "90s", "1m30s", "1h2m3s", "1:30", "1:02:03" -> seconds; null when unreadable. */
export function parseTimestamp(raw: string | null | undefined): number | null {
  const t = (raw ?? '').trim().toLowerCase()
  if (!t) return null
  if (/^\d+$/.test(t)) return Number(t)
  const hms = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/)
  if (hms && (hms[1] || hms[2] || hms[3])) return Number(hms[1] ?? 0) * 3600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0)
  const clock = t.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/)
  if (clock) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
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

export const watchUrl = (videoId: string, startSeconds?: number) =>
  `https://youtu.be/${videoId}${startSeconds ? `?t=${startSeconds}` : ''}`

export const embedUrl = (videoId: string, startSeconds?: number) =>
  `https://www.youtube-nocookie.com/embed/${videoId}${startSeconds ? `?start=${startSeconds}` : ''}`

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
