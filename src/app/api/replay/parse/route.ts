import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { DEFAULT_REPLAY_HOSTS, PRIVATE_REPLAY_MESSAGE, parseReplayUrl } from '@/lib/showdown-replay'
import { createLogger } from '@/lib/logger'
import { guarded } from '@/lib/api-guard'
import { TooLarge, readCapped } from '@/lib/read-capped'

const log = createLogger('api/replay/parse')

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_BYTES = 2_000_000
const TIMEOUT_MS = 8000

interface Replay { id: string; replayUrl: string; format: string; players: string[]; uploadtime: number | null; log: string }

// shortcut: per-instance cache, lost on recycle; move to a table if re-parsing gets busy.
const cache = new Map<string, Replay>()
// 200 logs of 2 MB would fill the instance's memory; a normal log is under 100 KB.
const MAX_CACHED_LOG = 200_000

/** Commissioner-added replay hosts. Only psim.us community servers qualify:
 *  an arbitrary hostname could resolve to an internal address. */
async function leagueHosts(leagueId: string | undefined): Promise<string[]> {
  if (!leagueId || !UUID_PATTERN.test(leagueId)) return DEFAULT_REPLAY_HOSTS
  try {
    const { data } = await createServiceRoleClient().from('leagues').select('settings').eq('id', leagueId).maybeSingle()
    const extra = (data?.settings as { replayHosts?: unknown } | null)?.replayHosts
    const hosts = Array.isArray(extra) ? extra.filter((h): h is string => typeof h === 'string' && /^[a-z0-9-]+\.psim\.us$/i.test(h)) : []
    return [...DEFAULT_REPLAY_HOSTS, ...hosts]
  } catch {
    return DEFAULT_REPLAY_HOSTS
  }
}

/**
 * Fetches a Showdown replay's log server-side for the match report.
 * The link is validated (host allowlist, replay id shape) before any request,
 * redirects are not followed and the body is size-capped. Parsing happens on
 * the client with the league's rosters and KO rules.
 */
export const POST = guarded('api/replay/parse', async (request: NextRequest) => {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Sign in to add a replay.' }, { status: 401 })

  let body: { url?: unknown; leagueId?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }
  if (typeof body?.url !== 'string' || body.url.length > 500) {
    return NextResponse.json({ error: 'Paste a Showdown replay link.' }, { status: 400 })
  }

  const parsed = parseReplayUrl(body.url, await leagueHosts(typeof body.leagueId === 'string' ? body.leagueId : undefined))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const cached = cache.get(parsed.jsonUrl)
  if (cached) return NextResponse.json({ replay: cached })

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(parsed.jsonUrl, {
      redirect: 'manual',
      signal: controller.signal,
      headers: { accept: 'application/json', 'user-agent': 'DraftPokemon replay reader' },
      cache: 'no-store',
    })
    if (res.status === 404) {
      const error = parsed.isPrivate ? 'Replay not found. Check the link.' : PRIVATE_REPLAY_MESSAGE
      return NextResponse.json({ error }, { status: 404 })
    }
    if (!res.ok) return NextResponse.json({ error: 'Showdown did not return the replay. Try again.' }, { status: 502 })
    const text = new TextDecoder().decode(await readCapped(res, MAX_BYTES))
    const data = JSON.parse(text) as { id?: unknown; format?: unknown; players?: unknown; log?: unknown; uploadtime?: unknown }
    if (typeof data.log !== 'string' || !data.log.includes('|player|')) {
      return NextResponse.json({ error: 'That replay has no battle log.' }, { status: 502 })
    }
    const replay: Replay = {
      id: parsed.id,
      replayUrl: parsed.replayUrl,
      format: typeof data.format === 'string' ? data.format : '',
      players: Array.isArray(data.players) ? data.players.filter((p): p is string => typeof p === 'string') : [],
      uploadtime: typeof data.uploadtime === 'number' ? data.uploadtime : null,
      log: data.log,
    }
    if (replay.log.length <= MAX_CACHED_LOG) {
      if (cache.size >= 200) cache.delete(cache.keys().next().value as string)
      cache.set(parsed.jsonUrl, replay)
    }
    return NextResponse.json({ replay })
  } catch (err) {
    if (err instanceof TooLarge) return NextResponse.json({ error: 'That replay is too large to read.' }, { status: 413 })
    log.error('replay fetch failed', err)
    const timedOut = (err as Error)?.name === 'AbortError'
    return NextResponse.json({ error: timedOut ? 'Showdown took too long. Try again.' : 'Could not read that replay.' }, { status: 502 })
  } finally {
    clearTimeout(timer)
  }
})
