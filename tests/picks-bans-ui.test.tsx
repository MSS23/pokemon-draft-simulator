import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('@/components/layout/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
const POOL = Array.from({ length: 30 }, (_, i) => ({
  id: String(i + 1),
  name: `Mon${i + 1}`,
  types: [{ name: i % 2 ? 'water' : 'fire', color: '#000' }],
  cost: 10,
  stats: { total: 400 + i, speed: 50 },
  abilities: [],
}))
vi.mock('@/lib/pokemon-api', () => ({ fetchPokemonForFormat: vi.fn(async () => POOL) }))

import VgcDraftPage from '@/app/vgc-draft/page'
import { applyAction, createSeries, currentTurn, availability, VGC_STANDARD, type SeriesState } from '@/lib/picks-bans/engine'

const LEGAL = new Set(POOL.map((p) => p.id))

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/vgc-draft')
  // Seed 0: the player (seat 0) wins the coin flip.
  vi.spyOn(Math, 'random').mockReturnValue(0)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const card = (name: string) => within(screen.getByRole('region', { name: 'Pokémon pool' })).getByRole('button', { name: new RegExp(`^${name}\\b`) })

describe('/vgc-draft practice', () => {
  it('starts a practice series, asks before banning, and the bot answers', async () => {
    render(<VgcDraftPage />)
    fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Kai' } })
    fireEvent.click(screen.getByRole('button', { name: /Practice vs bot/ }))
    expect(await screen.findByText('Your ban')).toBeVisible()
    expect(screen.getByTestId('turns-until-pick')).toHaveTextContent('6 turns until your next pick')

    fireEvent.click(card('Mon30'))
    const sheet = await screen.findByRole('dialog')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Ban Mon30' }))
    expect(card('Mon30')).toHaveAccessibleName('Mon30: Banned by you')
    expect(screen.getByText(/Practice bot is banning/)).toBeVisible()

    await waitFor(() => expect(screen.getByText('Your ban')).toBeVisible(), { timeout: 3000 })
    expect(within(screen.getByRole('region', { name: 'Pokémon pool' })).getAllByText('Banned by Practice bot')).toHaveLength(1)
    const saved = JSON.parse(window.localStorage.getItem('vgc-draft:practice:v1')!)
    expect(saved.games[0].actions).toHaveLength(2)
  })

  it('queues a Pokemon and highlights it on the player turn without submitting it', async () => {
    render(<VgcDraftPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Practice vs bot/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Mon5\b/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add to queue' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    const top = await screen.findByRole('button', { name: 'Top of your queue: Mon5' })
    expect(within(screen.getByRole('region', { name: 'Your queue' })).getByText('Mon5')).toBeVisible()
    expect(card('Mon5')).toHaveAccessibleName('Mon5')
    fireEvent.click(top)
    expect(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ban Mon5' })).toBeEnabled()
  })

  it('resumes a saved Fearless series and shows why game 1 picks are locked out', async () => {
    let state: SeriesState = createSeries({ formatId: 'vgc-reg-md', bestOf: 3, mode: 'fearless', sequence: VGC_STANDARD }, [{ name: 'Kai' }, { name: 'Practice bot' }], 0)
    for (let turn = currentTurn(state); turn; turn = currentTurn(state)) {
      const id = POOL.find((p) => availability(state, p.id).kind === 'available')!.id
      const r = applyAction(state, { type: turn.phase, seat: turn.seat, pokemonId: id }, LEGAL)
      if (!r.ok) throw new Error(r.error)
      state = r.state
    }
    const kaiFirstPick = state.games[0].actions.find((a) => a.kind === 'pick' && a.seat === 0)!.pokemonId
    for (const cmd of [{ type: 'reportWinner', seat: 0, winner: 1 }, { type: 'reportWinner', seat: 1, winner: 1 }, { type: 'nextGame', seat: 0 }] as const) {
      const r = applyAction(state, cmd, LEGAL)
      if (!r.ok) throw new Error(r.error)
      state = r.state
    }
    window.localStorage.setItem('vgc-draft:practice:v1', JSON.stringify(state))

    render(<VgcDraftPage />)
    const name = `Mon${kaiFirstPick}`
    await waitFor(() => expect(card(name)).toHaveAccessibleName(`${name}: Used in Game 1 by Kai`))
    expect(screen.getByRole('region', { name: 'Series so far' })).toHaveTextContent('Game 1 · Practice bot won')
    fireEvent.click(card(name))
    expect(within(await screen.findByRole('dialog')).getByRole('button', { name: `Ban ${name}` })).toBeDisabled()
  })
})

describe('/vgc-draft small labels', () => {
  const finished = (name: string) => {
    let state: SeriesState = createSeries({ formatId: 'vgc-reg-md', bestOf: 1, mode: 'standard', sequence: VGC_STANDARD }, [{ name }, { name: 'Practice bot' }], 0)
    for (let turn = currentTurn(state); turn; turn = currentTurn(state)) {
      const id = POOL.find((p) => availability(state, p.id).kind === 'available')!.id
      const r = applyAction(state, { type: turn.phase, seat: turn.seat, pokemonId: id }, LEGAL)
      if (!r.ok) throw new Error(r.error)
      state = r.state
    }
    window.localStorage.setItem('vgc-draft:practice:v1', JSON.stringify(state))
    render(<VgcDraftPage />)
  }

  it('a player without a name is "You", never "You (You)"', async () => {
    finished('You')
    expect(await screen.findByRole('region', { name: /Game 1 result/ })).toHaveTextContent('You')
    expect(screen.queryByText('You (You)')).toBeNull()
  })

  it('a named player keeps the name, and the type filter has room for "All types"', async () => {
    finished('Kai')
    expect((await screen.findAllByText('You (Kai)')).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Filter by type')).toHaveClass('min-w-[104px]')
  })
})

describe('/vgc-draft rooms', () => {
  it('points to practice mode when online rooms are not available yet', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'rooms_unavailable' }), { status: 503 }))
    render(<VgcDraftPage />)
    fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Kai' } })
    fireEvent.click(screen.getByRole('button', { name: /Create room/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Online rooms are not available yet. Practice against the bot instead.')
  })

  it('asks a signed-out invitee for a name before taking seat 2', async () => {
    const room = {
      code: 'ABC123', version: 0, seat: null, seats: [true, false], expiresAt: '2099-01-01T00:00:00Z',
      state: createSeries({ formatId: 'vgc-reg-md', bestOf: 3, mode: 'fearless', sequence: VGC_STANDARD }, [{ name: 'Kai' }, { name: '' }], 0),
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(room), { status: 200 }))
    window.history.replaceState(null, '', '/vgc-draft?room=abc123')
    render(<VgcDraftPage />)
    expect(await screen.findByText('Kai invited you to a 1v1 draft')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Join as player 2' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ash' } })
    expect(screen.getByRole('button', { name: 'Join as player 2' })).toBeEnabled()
  })
})
