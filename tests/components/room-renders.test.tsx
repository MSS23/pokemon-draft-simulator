/** What a second, a key and a refetch may render in the draft room, and what its first load asks for. */
import { readFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Pokemon } from '@/types'

const poolRender = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prep/format-rules', async original => {
  const actual = await original<typeof import('@/lib/prep/format-rules')>()
  return { ...actual, getPrepRules: (id?: string) => { poolRender(); return actual.getPrepRules(id) } }
})
const reads = vi.hoisted(() => ({ uuid: [] as Array<{ id: string } | null>, asked: 0 }))
vi.mock('@/lib/server-clock', async original => ({
  ...(await original<object>()), syncServerClockOffset: async () => 0, getServerClockOffsetMs: () => 0, isServerClockSynced: () => true,
}))
vi.mock('@/lib/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: () => {} }
  const query = {
    select: () => query, eq: () => query, order: async () => ({ data: [], error: null }),
    single: async () => { reads.asked++; const data = reads.uuid.shift() ?? null; return { data, error: data ? null : { message: 'down' } } },
  }
  return { supabase: { from: () => query, channel: () => channel, removeChannel: () => {} }, prepareRealtimeAuth: async () => ({ token: 't', signedIn: true }) }
})
vi.mock('@/lib/wishlist-service', () => ({ WishlistService: { getUserWishlist: async () => [], subscribeToWishlistChanges: () => null } }))

import { ClockValue, RoomClock } from '@/components/draft/room/RoomClock'
import { RoomPool } from '@/components/draft/room/RoomPool'
import { RoomSkeleton } from '@/components/draft/room/RoomSkeleton'
import { useFormePricing } from '@/hooks/useFormePricing'
import { useWishlistSync } from '@/hooks/useWishlistSync'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('RoomClock', () => {
  it('a second renders the clock and nothing else of the room', async () => {
    vi.useFakeTimers()
    const room = vi.fn(() => null)
    const Room = () => room()
    render(
      <RoomClock
        timers={{ turnStartedAt: new Date().toISOString(), timeLimit: 60, isDrafting: true, isUserTurn: false, draftId: 'd', roomCode: 'ABCDEF' } as never}
        alerts={{ isUserTurn: false, draftStatus: 'drafting', muted: true } as never}
        lot={{ auction_end: new Date(Date.now() + 30_000).toISOString(), status: 'active' } as never}
        lotPausedAt={null}
      >
        <Room />
        <ClockValue>{c => <output>{c.pickTimeRemaining} {c.lotTimeRemaining}</output>}</ClockValue>
      </RoomClock>,
    )
    await act(async () => { await vi.advanceTimersByTimeAsync(5100) })
    expect(screen.getByRole('status').textContent).toBe('55 25')
    expect(room).toHaveBeenCalledTimes(1)
  })
})

const mon = (i: number) => ({
  id: String(i), name: `Mon${i}`, types: [{ name: 'fire', color: '#f00' }], abilities: [], cost: 5, isLegal: true,
  stats: { hp: 50, attack: 50, defense: 50, specialAttack: 50, specialDefense: 50, speed: 50, total: 300 },
}) as unknown as Pokemon

describe('RoomPool', () => {
  const client = new QueryClient()
  const stable = {
    pokemon: [1, 2, 3, 12].map(mon), availableTotal: 4, summary: null, canFilterAffordable: false,
    draftedPokemonIds: [] as string[], onViewDetails: vi.fn(),
  }
  const room = () => (
    <QueryClientProvider client={client}><RoomPool {...stable} /></QueryClientProvider>
  )

  it('filters by its own search, and a room render with the same props leaves it alone', async () => {
    const { rerender } = render(room())
    const before = poolRender.mock.calls.length
    rerender(room())
    expect(before).toBeGreaterThan(0)
    expect(poolRender.mock.calls.length).toBe(before)

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mon1' } })
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2))
  })
})

describe('first load', () => {
  it('asks for the Pokemon index in the first HTML, at the address the pool reads later', () => {
    const html = renderToString(<RoomSkeleton roomCode="ABCDEF" />)
    const { pokemonIndexHash } = JSON.parse(readFileSync('public/data/format-manifest.json', 'utf8'))
    expect(html).toContain('Connecting to draft room')
    expect(html).toContain('href="/data/format-manifest.json"')
    expect(html).toContain(`href="/data/pokemon_index_${pokemonIndexHash}.json"`)
  })

  it('reads the forme pricing from the settings it is given, shared when there is none', async () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    expect(renderHook(() => useFormePricing(undefined), { wrapper }).result.current.mode).toBe('shared')
    const stored = { mode: 'separate', exclusive: true, prices: { 'charizard-mega-x': 20 }, groups: { 10034: 'charizard' } }
    const { result } = renderHook(() => useFormePricing(stored), { wrapper })
    await waitFor(() => expect(result.current).toMatchObject({ mode: 'separate', exclusive: true }))
  })

  it('asks for the draft id once for the queue and its channel, and again after a failure', async () => {
    reads.asked = 0; reads.uuid = [{ id: 'uuid' }]
    const first = renderHook(() => useWishlistSync({ draftId: 'abcdef', participantId: 'p1' }))
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    expect(reads.asked).toBe(1)
    first.unmount()

    reads.asked = 0; reads.uuid = [null, { id: 'uuid' }]
    const second = renderHook(p => useWishlistSync(p), { initialProps: { draftId: 'abcdef', participantId: 'p1', enabled: true } })
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    second.rerender({ draftId: 'abcdef', participantId: 'p1', enabled: false })
    second.rerender({ draftId: 'abcdef', participantId: 'p1', enabled: true })
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    expect(reads.asked).toBe(2)
  })
})
