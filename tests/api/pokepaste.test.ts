import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/pokepaste/route'

const get = (url: string) => GET(new NextRequest(`http://localhost/api/pokepaste?url=${encodeURIComponent(url)}`))
afterEach(() => vi.unstubAllGlobals())

describe('GET /api/pokepaste', () => {
  it('returns the raw paste and never follows a redirect', async () => {
    const fetchMock = vi.fn(async () => new Response('Garchomp @ Life Orb'))
    vi.stubGlobal('fetch', fetchMock)
    const res = await get('https://pokepast.es/abc123')
    expect(await res.text()).toBe('Garchomp @ Life Orb')
    expect(fetchMock).toHaveBeenCalledWith('https://pokepast.es/abc123/raw', expect.objectContaining({ redirect: 'manual', signal: expect.any(AbortSignal) }))
  })

  it('refuses other hosts without a request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await get('https://example.com/abc')).status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers 413 for an oversized body and 502 for a redirect or a network error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(100_001))))
    expect((await get('pokepast.es/a')).status).toBe(413)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/' } })))
    expect((await get('pokepast.es/a')).status).toBe(502)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('timeout') }))
    expect((await get('pokepast.es/a')).status).toBe(502)
  })
})
