/**
 * Showdown replay links, apart from the parser in showdown-replay.ts: most
 * pages only show a link and must not download the parser for it.
 */

export const DEFAULT_REPLAY_HOSTS = ['replay.pokemonshowdown.com']

export type ReplayUrlResult =
  | { ok: true; id: string; host: string; isPrivate: boolean; replayUrl: string; jsonUrl: string }
  | { ok: false; error: string }

const REPLAY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)?-\d{1,12}(?:-[a-z0-9]{1,64}pw)?$/

/** True for a plain DNS hostname a commissioner may allowlist (no IPs, ports or userinfo). */
export function isAllowlistableHost(host: string): boolean {
  const h = host.trim().toLowerCase()
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) return false
  if (/^\d+(\.\d+)*$/.test(h)) return false // IPv4 literal
  return h.split('.').every(label => label.length > 0 && label.length <= 63 && !label.startsWith('-') && !label.endsWith('-'))
}

/**
 * Validates a pasted replay link before any request is made. Accepts
 * replay.pokemonshowdown.com/<id> with or without https://, a trailing slash,
 * .json / .log, query and hash, and private ids ending in <password>pw.
 * Other hosts only when listed in allowedHosts.
 */
export function parseReplayUrl(raw: string, allowedHosts: string[] = DEFAULT_REPLAY_HOSTS): ReplayUrlResult {
  const input = raw.trim()
  if (!input) return { ok: false, error: 'Paste a Showdown replay link.' }
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`)
  } catch {
    return { ok: false, error: 'That is not a valid link.' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, error: 'That is not a valid link.' }
  if (url.username || url.password || url.port) return { ok: false, error: 'That is not a Showdown replay link.' }
  const host = url.hostname.toLowerCase()
  const allowed = allowedHosts.map(h => h.toLowerCase()).filter(isAllowlistableHost)
  if (!allowed.includes(host)) {
    if (host === 'play.pokemonshowdown.com') return { ok: false, error: 'That is a live battle link. Save the replay and paste the replay link instead.' }
    return { ok: false, error: `Replays from ${host || 'that site'} are not allowed in this league.` }
  }
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length !== 1) return { ok: false, error: 'That is not a Showdown replay link.' }
  const id = decodeURIComponentSafe(segments[0]).toLowerCase().replace(/\.(json|log)$/, '')
  if (!REPLAY_ID.test(id)) return { ok: false, error: 'That is not a Showdown replay link.' }
  return {
    ok: true,
    id,
    host,
    isPrivate: /-[a-z0-9]+pw$/.test(id),
    replayUrl: `https://${host}/${id}`,
    jsonUrl: `https://${host}/${id}.json`,
  }
}

/** A stored replay link that is safe to show: a coach can save any text. Undefined for every other site. */
export function shownReplayUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const psim = /^https:\/\/([a-z0-9-]+\.psim\.us)\//i.exec(raw.trim())?.[1]
  const result = parseReplayUrl(raw, [...DEFAULT_REPLAY_HOSTS, ...(psim ? [psim] : [])])
  return result.ok ? result.replayUrl : undefined
}

function decodeURIComponentSafe(s: string): string {
  try { return decodeURIComponent(s) } catch { return '' }
}

export const PRIVATE_REPLAY_MESSAGE = 'This replay is private. Paste the full private link (it ends in pw).'
