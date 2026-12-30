import type { ReactNode } from 'react'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SpectateRoomPage from '@/app/spectate/[id]/page'
import { getServerFormatPool } from '@/lib/server-format-pool'

const mocks = vi.hoisted(() => ({ room: vi.fn(), tables: {} as Record<string, unknown[]> }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ id: 'ABC123' }) }))
vi.mock('@/hooks/useDraftRealtime', () => ({ useDraftStateWithRealtime: mocks.room }))
vi.mock('@/lib/notification-service', () => ({ notificationService: { getPermissionStatus: () => ({ granted: false }) } }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  const rows = () => mocks.tables[table] ?? []
  const q: Record<string, unknown> = {
    single: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(done),
  }
  for (const m of ['select', 'eq', 'order', 'range']) q[m] = () => q
  return q
} } }))

beforeEach(() => {
  mocks.tables = {}
  vi.stubGlobal('fetch', async (url: string) => new Response(await readFile(join(process.cwd(), 'public', String(url)), 'utf8')))
})
afterEach(() => vi.unstubAllGlobals())

type Pick = { id: string; name: string; cost?: number | null; tier?: string }
function spectate(settings: object, pick: Pick, customFormatId: string | null = null) {
  mocks.room.mockReturnValue({
    connectionStatus: { status: 'connected' },
    draftState: {
      draft: { id: 'd', status: 'completed', format: 'snake', current_turn: 1, ruleset: 'regulation-h', custom_format_id: customFormatId, settings: { pokemonPerTeam: 6, ...settings } },
      participants: [], auctions: [],
      picks: [{ id: 'p1', team_id: 'red', pokemon_id: pick.id, pokemon_name: pick.name, cost: pick.cost, tier_name: pick.tier ?? null }],
      teams: [{ id: 'red', name: 'Red', draft_order: 1 }],
    },
  })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SpectateRoomPage /></QueryClientProvider>)
}
/** The first test also pays for loading the catalogue. */
const SLOW = { timeout: 10_000 }
const roster = (title: string) => screen.findByTitle(title, {}, SLOW)
const garchomp = () => screen.findByRole('article', { name: /^Garchomp, / }, SLOW)

vi.setConfig({ testTimeout: 30_000 })

it('legacy draft without saved prices: the roster shows what was paid and the pool the format price', async () => {
  spectate({ formatId: 'vgc-reg-mc' }, { id: '6', name: 'Charizard', cost: 25 })
  expect(await roster('Charizard (25pts)')).toBeVisible()
  const price = (await getServerFormatPool('vgc-reg-mc')).entries.find(e => e.id === '445')!.cost
  expect(price).toBeGreaterThan(0)
  expect(await garchomp()).toHaveAccessibleName(`Garchomp, ${price} points`)
})

it('normal draft: the pool shows the prices the draft saved, not the current format price', async () => {
  mocks.tables.pokemon_tiers = [{ pokemon_id: '445', cost: 77 }]
  spectate({ formatId: 'vgc-reg-md' }, { id: '6', name: 'Charizard', cost: 25 })
  expect(await roster('Charizard (25pts)')).toBeVisible()
  expect(await garchomp()).toHaveAccessibleName('Garchomp, 77 points')
})

it('a format hidden from new drafts still shows the price its draft room charges', async () => {
  spectate({ formatId: 'vgc-reg-h' }, { id: '6', name: 'Charizard', cost: 10 })
  expect(await roster('Charizard (10pts)')).toBeVisible()
  const charged = (await getServerFormatPool('vgc-reg-h')).entries.find(e => e.id === '445')!.cost
  expect(await garchomp()).toHaveAccessibleName(`Garchomp, ${charged} points`)
})

it('custom pool: the pool and its own prices show', async () => {
  mocks.tables.custom_formats = [{ pokemon_pricing: { garchomp: 13 } }]
  spectate({ formatId: 'custom' }, { id: '6', name: 'Charizard', cost: 25 }, 'custom-1')
  expect(await garchomp()).toHaveAccessibleName('Garchomp, 13 points')
})

it('tiered draft: the roster shows the tier, not points', async () => {
  spectate({ formatId: 'vgc-reg-mc', scoringSystem: 'tiered', tierConfig: { tiers: [{ name: 'S', cost: 60, minCost: 20, slotsPerTeam: 1, color: '#f00' }] } }, { id: '6', name: 'Charizard', cost: 60, tier: 'S' })
  expect(await roster('Charizard [S]')).toBeVisible()
})

it('tiered draft: a pick with no saved tier and no price says so instead of taking the lowest tier', async () => {
  const tiers = [{ name: 'S', cost: 60, minCost: 20, slotsPerTeam: 1, color: '#f00' }, { name: 'E', cost: 2, minCost: 0, slotsPerTeam: 1, color: '#00f' }]
  spectate({ formatId: 'vgc-reg-mc', scoringSystem: 'tiered', tierConfig: { tiers } }, { id: '6', name: 'Charizard', cost: null })
  const tile = await roster('Charizard (price unavailable)')
  expect(tile).toHaveTextContent('price unavailable')
  expect(tile).not.toHaveTextContent(/\bE\b/)
})

it('says the price is unavailable when nothing recorded it, never 0', async () => {
  spectate({ formatId: 'vgc-reg-mc' }, { id: '6', name: 'Charizard', cost: null })
  expect(await roster('Charizard (price unavailable)')).toBeVisible()
  expect(screen.queryByTitle(/0pts/)).toBeNull()
})
