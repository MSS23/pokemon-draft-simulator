import type { ReactNode } from 'react'
import { act } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render as renderUi, screen, waitFor, within } from '@testing-library/react'

vi.mock('@/components/layout/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true, useIsMobile: () => false }))
const POOL = Array.from({ length: 30 }, (_, i) => ({
  id: String(i + 1),
  name: `Mon${i + 1}`,
  types: [{ name: i % 2 ? 'water' : 'fire', color: '#000' }],
  cost: 10,
  stats: { total: 400 + i, speed: 50 },
  abilities: [],
}))
vi.mock('@/lib/pokemon-api', () => ({
  fetchPokemonForFormat: vi.fn(async () => POOL),
  loadPrepData: vi.fn(async () => { throw new Error('no movepools in this test') }),
}))

import '@/components/picks-bans/PbSeries' // loaded lazily by the page: a cold first import can outlast a findBy
import VgcDraftPage from '@/app/vgc-draft/page'
import { VgcDraft } from '@/components/picks-bans/VgcDraft'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import { parsePokePaste } from '@/lib/pokepaste-parser'
import { applyAction, createSeries, currentTurn, availability, VGC_STANDARD, type SeriesState } from '@/lib/picks-bans/engine'

const render = (ui: ReactNode) =>
  renderUi(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>)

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
    render(<VgcDraft />)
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
    render(<VgcDraft />)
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

    render(<VgcDraft />)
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
    render(<VgcDraft />)
  }

  it('a player without a name is "You", never "You (You)"', async () => {
    finished('You')
    expect(await screen.findByRole('region', { name: /Game 1 result/ })).toHaveTextContent('You')
    expect(screen.queryByText('You (You)')).toBeNull()
  })

  it.each([['You', 0, 'You win the series 1–0'], ['Kai', 1, 'Practice bot wins the series 1–0']] as const)('the headline reads right for %s when seat %s wins', async (name, winner, text) => {
    finished(name)
    fireEvent.click(await screen.findByRole('button', { name: winner === 0 ? 'I won' : 'Practice bot won' }))
    expect(await screen.findByText(text)).toBeVisible()
  })

  it('a named player keeps the name, and the type filter has room for "All types"', async () => {
    finished('Kai')
    expect((await screen.findAllByText('You (Kai)')).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Filter by type')).toHaveClass('min-w-[104px]')
  })
})

describe('/vgc-draft completion export', () => {
  const CURATED = ['charizard', 'incineroar', 'rillaboom', 'sneasler', 'whimsicott', 'garchomp', 'kingambit', 'gholdengo', 'sinistcha', 'pelipper', 'milotic', 'sylveon', 'dragapult']
  /** A finished one-game series: my picks are the first six curated species still free on my turns. */
  const finish = async (names: string[], formatId = 'vgc-reg-mc') => {
    const pool = POOL.map((p, i) => ({ ...p, name: names[i] ?? p.name, abilities: ['Blaze'] }))
    vi.mocked(fetchPokemonForFormat).mockResolvedValue(pool as never)
    let state: SeriesState = createSeries({ formatId, bestOf: 1, mode: 'standard', sequence: VGC_STANDARD }, [{ name: 'Kai' }, { name: 'Practice bot' }], 0)
    for (let turn = currentTurn(state); turn; turn = currentTurn(state)) {
      const free = POOL.filter((p) => availability(state, p.id).kind === 'available')
      const mine = turn.phase === 'pick' && turn.seat === 0
      const r = applyAction(state, { type: turn.phase, seat: turn.seat, pokemonId: (mine ? free[0] : free[free.length - 1]).id }, LEGAL)
      if (!r.ok) throw new Error(r.error)
      state = r.state
    }
    window.localStorage.setItem('vgc-draft:practice:v1', JSON.stringify(state))
    render(<VgcDraft />)
    return screen.findByRole('region', { name: /Game 1 result/ })
  }
  const writeText = vi.fn(async (_text: string) => {})
  beforeEach(() => {
    writeText.mockClear()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  })

  it('copies six full sets in one click, and still offers the species-only list', async () => {
    const result = await finish(CURATED)
    fireEvent.click(within(result).getByRole('button', { name: 'Copy playable Showdown team' }))
    const team = parsePokePaste(writeText.mock.calls[0][0])
    expect(team.map((s) => s.name)).toEqual(['Charizard', 'Incineroar', 'Rillaboom', 'Sneasler', 'Whimsicott', 'Garchomp'])
    expect(team.every((s) => s.moves.length === 4 && s.item && s.ability && s.nature)).toBe(true)
    fireEvent.click(within(result).getByRole('button', { name: 'Species only' }))
    expect(writeText.mock.calls[1][0]).toBe('Charizard\n\nIncineroar\n\nRillaboom\n\nSneasler\n\nWhimsicott\n\nGarchomp\n')
  })

  it('shows all six sets in the preview drawer', async () => {
    const result = await finish(CURATED)
    fireEvent.click(within(result).getByRole('button', { name: /^Preview sets/ }))
    expect(result.querySelectorAll('[data-preview-set]')).toHaveLength(6)
    expect(result).toHaveTextContent('Parting Shot')
  })

  it('without movepools it says so and keeps Species only', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    const result = await finish([], 'vgc-reg-mb') // the page keeps each format's pool, so not the one used above
    expect(within(result).getByRole('button', { name: 'Copy playable Showdown team' })).toBeDisabled()
    expect(within(result).getByRole('button', { name: 'Species only' })).toBeEnabled()
    expect(await within(result).findByText(/Species only still works/, {}, { timeout: 4000 })).toBeVisible()
  })
})

describe('/vgc-draft rooms', () => {
  it('points to practice mode when online rooms are not available yet', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'rooms_unavailable' }), { status: 503 }))
    render(<VgcDraft />)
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
    render(await VgcDraftPage({ searchParams: Promise.resolve({ room: 'abc123' }) }))
    expect(await screen.findByText('Kai invited you to a 1v1 draft')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Join as player 2' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ash' } })
    expect(screen.getByRole('button', { name: 'Join as player 2' })).toBeEnabled()
  })
})

describe('/vgc-draft before and right after the scripts run', () => {
  const serverHtml = async (params = {}) => renderToString(
    <QueryClientProvider client={new QueryClient()}>{await VgcDraftPage({ searchParams: Promise.resolve(params) })}</QueryClientProvider>)
  /** Puts the server's HTML on the page, lets `before` act on it, then hydrates it and returns what React complained about. */
  const hydrate = async (params: { room?: string }, before?: (root: HTMLElement) => void) => {
    const root = document.body.appendChild(document.createElement('div'))
    root.innerHTML = await serverHtml(params)
    before?.(root)
    const errors: unknown[] = []
    const page = await VgcDraftPage({ searchParams: Promise.resolve(params) })
    let app!: Root
    await act(async () => {
      app = hydrateRoot(root, <QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>, { onRecoverableError: (e) => errors.push(e) })
    })
    onTestFinished(() => { act(() => app.unmount()); root.remove() })
    return errors
  }

  it('the server sends the whole setup screen, and a loading line for an invite', async () => {
    const html = await serverHtml()
    for (const text of ['Practice vs bot', 'Create room', 'Each game: 3 bans each', 'Your name']) expect(html).toContain(text)
    expect(html).not.toContain('Preparing your draft')
    const invite = await serverHtml({ room: 'abc123' })
    expect(invite).toContain('Preparing your draft')
    expect(invite).not.toContain('Practice vs bot')
  })

  it('applies the saved setup after hydration, with no mismatch', async () => {
    window.localStorage.setItem('vgc-draft:setup:v1', JSON.stringify({ name: 'Kai', formatId: 'vgc-reg-mc', bestOf: 5, mode: 'standard' }))
    expect(await hydrate({})).toEqual([])
    expect(screen.getByLabelText('Your name')).toHaveValue('Kai')
    expect(screen.getByLabelText('Regulation')).toHaveValue('vgc-reg-mc')
    expect(screen.getByRole('radio', { name: 'Bo5' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Standard' })).toBeChecked()
  })

  it('keeps what was entered before the scripts ran; the rest comes from the saved setup', async () => {
    window.localStorage.setItem('vgc-draft:setup:v1', JSON.stringify({ name: 'Kai', formatId: 'vgc-reg-mc', bestOf: 5, mode: 'standard' }))
    await hydrate({}, (root) => {
      root.querySelector<HTMLInputElement>('#pb-name')!.value = 'Ash'
      root.querySelector<HTMLInputElement>('#pb-code')!.value = 'abc123'
      root.querySelector<HTMLInputElement>('[name=bestOf][value="1"]')!.checked = true
    })
    expect(screen.getByLabelText('Your name')).toHaveValue('Ash')
    expect(screen.getByLabelText('Join with code')).toHaveValue('ABC123')
    expect(screen.getByRole('radio', { name: 'Bo1' })).toBeChecked()
    expect(screen.getByLabelText('Regulation')).toHaveValue('vgc-reg-mc')
  })
})
