import { NextRequest, NextResponse } from 'next/server'
import { TooLarge, readCapped } from '@/lib/read-capped'

// A six-Pokemon paste is about 1 KB.
const MAX_BYTES = 100_000
const TIMEOUT_MS = 8000

/**
 * Server-side proxy for pokepast.es — the site sends no CORS headers, so
 * browser-side fetches of paste URLs always fail. Locked to pokepast.es
 * to avoid being an open proxy: redirects are refused, time and size are capped.
 */
export async function GET(req: NextRequest) {
  const url = req.nextUrl.searchParams.get('url')
  if (!url) {
    return NextResponse.json({ error: 'url parameter required' }, { status: 400 })
  }

  let parsed: URL
  try {
    parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
  } catch {
    return NextResponse.json({ error: 'Invalid URL' }, { status: 400 })
  }

  if (parsed.hostname !== 'pokepast.es') {
    return NextResponse.json({ error: 'Only pokepast.es URLs are supported' }, { status: 400 })
  }

  let path = parsed.pathname.replace(/\/+$/, '')
  if (!path.endsWith('/raw')) path += '/raw'

  let text: string
  try {
    const upstream = await fetch(`https://pokepast.es${path}`, {
      headers: { 'user-agent': 'pokemon-draft-simulator' },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Next's fetch cache would read the whole body before the cap applies.
      cache: 'no-store',
    })
    if (!upstream.ok) return NextResponse.json({ error: 'Failed to fetch PokePaste' }, { status: 502 })
    text = new TextDecoder().decode(await readCapped(upstream, MAX_BYTES))
  } catch (error) {
    if (error instanceof TooLarge) return NextResponse.json({ error: 'That paste is too large.' }, { status: 413 })
    return NextResponse.json({ error: 'Could not reach PokePaste. Try again.' }, { status: 502 })
  }
  return new NextResponse(text, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=300',
    },
  })
}
