/** MVP tab: sort, filters, empty state, and the share card's two buttons. */
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true, useIsMobile: () => false }))
const load = vi.fn()
vi.mock('@/lib/league-service', () => ({ LeagueService: { getLeagueScoutingData: () => load() } }))
vi.mock('@/lib/share-card', async original => ({ ...await original<object>(), loadSprite: async () => null }))
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/notifications', () => ({ notify }))

import { LeagueMvp, MvpBoard } from '@/components/league/LeagueMvp'
import type { MvpRow } from '@/lib/league-mvp'

const row = (pickId: string, name: string, over: Partial<MvpRow> = {}): MvpRow => ({
  key: pickId, pickId, pokemonId: '1', name, teamId: 'A', teamName: 'Alpha', kos: 1, passive: 0, deaths: 0, diff: 1, games: 1, bringPct: 50, mega: false, captain: false, ...over,
})
const rows = [
  row('1', 'garchomp', { kos: 7, passive: 2, deaths: 4, diff: 3, games: 5, bringPct: 83 }),
  row('2', 'charizard-mega-y', { kos: 5, deaths: 1, diff: 4, games: 4, mega: true }),
  row('3', 'incineroar', { games: 6, bringPct: null, captain: true }),
]
const standings = { league: 'Rage', week: 2, teams: [] }
const order = () => within(screen.getByRole('table', { name: 'Best performers' })).getAllByRole('row').slice(1).map(r => r.getAttribute('data-mvp-row'))

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  HTMLCanvasElement.prototype.toBlob = function (done) { done(new Blob(['png'], { type: 'image/png' })) }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('best performers', () => {
  it('shows every number, sorts, and filters', () => {
    render(<MvpBoard rows={rows} standings={standings} />)
    expect(order()).toEqual(['garchomp', 'charizard-mega-y', 'incineroar'])
    expect(screen.getByRole('row', { name: /Garchomp Alpha 7 2 passive 4 \+3 83% 5/ })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'games' } })
    expect(order()).toEqual(['incineroar', 'garchomp', 'charizard-mega-y'])
    fireEvent.click(screen.getByRole('button', { name: 'Megas' }))
    expect(order()).toEqual(['charizard-mega-y'])
    fireEvent.click(screen.getByRole('button', { name: 'Tera Captains' }))
    expect(order()).toEqual(['incineroar'])
  })

  it('explains an empty league, and an empty filter', async () => {
    load.mockResolvedValue({ matches: [], legacy: new Map(), picks: new Map() })
    const wrap = (ui: ReactNode) => <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
    render(wrap(<LeagueMvp leagueId="l" draftId={null} teams={[]} standings={standings} />))
    expect(await screen.findByText('No match reports yet.')).toBeInTheDocument()
    cleanup()
    render(<MvpBoard rows={[rows[0]]} standings={standings} />)
    fireEvent.click(screen.getByRole('button', { name: 'Tera Captains' }))
    expect(screen.getByText(/No declared Tera Captain/)).toBeInTheDocument()
  })
})

describe('failed load', () => {
  it('offers Try again and no table or share card', async () => {
    load.mockRejectedValue(new Error('offline'))
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LeagueMvp leagueId="l" draftId={null} teams={[]} standings={standings} /></QueryClientProvider>)
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Standings card/ })).toBeNull()
  })
})

describe('share card', () => {
  const open = async () => {
    render(<MvpBoard rows={rows} standings={standings} />)
    fireEvent.click(screen.getByRole('button', { name: /^Standings card/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy image' })).toBeEnabled())
  }
  it('downloads a named PNG', async () => {
    await open()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const saved: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download) })
    fireEvent.click(screen.getByRole('button', { name: 'Download PNG' }))
    await waitFor(() => expect(saved).toEqual(['rage-standings-week-2.png']))
  })
  it('copies the image, and points to Download when the browser refuses', async () => {
    await open()
    const write = vi.fn(async () => {})
    vi.stubGlobal('ClipboardItem', class { constructor(public items: Record<string, Promise<Blob>>) {} })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Image copied'))
    write.mockRejectedValue(new Error('denied'))
    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not copy the image', expect.stringContaining('Download PNG')))
  })
})
