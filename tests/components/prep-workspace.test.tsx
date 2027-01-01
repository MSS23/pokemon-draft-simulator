/**
 * Matchup Prep outside a league: /draft/[id]/prep loads a plain draft (no league,
 * no schedule) and renders the prep workspace for two of its teams.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const dataDir = join(__dirname, '..', '..', 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8'))
const prep = JSON.parse(readFileSync(join(dataDir, `prep_${manifest.prepDataHash}.json`), 'utf8'))

const nav = vi.hoisted(() => ({ search: '', replace: vi.fn() }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'ABCDEF' }),
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}))
vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-b' } }) }))
vi.mock('@/lib/user-session', () => ({ UserSessionService: { getOrCreateSession: vi.fn() } }))
vi.mock('@/lib/pokemon-api', () => ({ loadPrepData: async () => prep }))

const entry = (name: string, types: string[], s: number[], abilities: string[]) => ({
  name, types: types.map(t => ({ name: t })), abilities,
  stats: { hp: s[0], attack: s[1], defense: s[2], specialAttack: s[3], specialDefense: s[4], speed: s[5] },
})
vi.mock('@/hooks/usePokemon', () => ({
  usePokemonIndexById: () => ({
    data: new Map([
      ['445', entry('garchomp', ['dragon', 'ground'], [108, 130, 95, 80, 85, 102], ['Sand Veil', 'Rough Skin'])],
      ['727', entry('incineroar', ['fire', 'dark'], [95, 115, 90, 80, 90, 60], ['Blaze', 'Intimidate'])],
      ['748', entry('toxapex', ['poison', 'water'], [50, 63, 152, 53, 142, 35], ['Merciless', 'Limber', 'Regenerator'])],
      ['977', entry('dondozo', ['water'], [150, 100, 115, 65, 65, 35], ['Unaware', 'Oblivious', 'Water Veil'])],
    ]),
  }),
}))

const team = (id: string, name: string, order: number, owner: string) => ({ id, name, draft_order: order, owner_id: owner })
const pick = (id: string, teamId: string, pokemonId: string, name: string, order: number) =>
  ({ id, team_id: teamId, pokemon_id: pokemonId, pokemon_name: name, pick_order: order })
const getDraftState = vi.fn(async (_id: string) => ({
  draft: { id: '11111111-2222-3333-4444-555555555555', name: 'Friday draft', status: 'completed', settings: { formatId: 'vgc-reg-mc' } },
  teams: [team('t1', 'Alpha', 1, 'user-a'), team('t2', 'Bravo', 2, 'user-b'), team('t3', 'Charlie', 3, 'user-c')],
  participants: [],
  picks: [
    pick('p1', 't1', '445', 'Garchomp', 1), pick('p2', 't2', '727', 'Incineroar', 2), pick('p3', 't3', '748', 'Toxapex', 3),
    pick('p4', 't3', '977', 'Dondozo', 4), pick('p5', 't2', '977', 'Dondozo', 5), pick('p6', 't1', '748', 'Toxapex', 6),
  ],
}))
vi.mock('@/lib/draft-service', () => ({ DraftService: { getDraftState: (id: string) => getDraftState(id) } }))

import DraftPrepPage from '@/app/draft/[id]/prep/page'
import { PrepWorkspace } from '@/components/prep/PrepWorkspace'

/** The first use of a tab also loads its module. */
const TAB_CODE = { timeout: 10_000 }

const renderPage = () =>
  render(<QueryClientProvider client={new QueryClient()}><DraftPrepPage /></QueryClientProvider>)

const selected = (label: string) => {
  const select = screen.getByLabelText(label) as HTMLSelectElement
  return select.options[select.selectedIndex].text
}

vi.setConfig({ testTimeout: 20_000 })

describe('/draft/[id]/prep (no league)', () => {
  beforeEach(() => { localStorage.clear(); nav.search = ''; getDraftState.mockClear() })

  it('loads the draft by room code and preps your team against another', async () => {
    renderPage()
    await screen.findByRole('tab', { name: 'Matchup doc' })
    expect(getDraftState).toHaveBeenCalledWith('abcdef')
    expect(screen.getByRole('heading', { name: 'Matchup Prep' })).toBeTruthy()
    fireEvent.click(screen.getByText('Change'))
    expect(selected('Your team')).toBe('Bravo (you)')
    expect(selected('Opponent')).toBe('Alpha')
    expect(screen.getByText('Pokemon Champions Regulation M-C')).toBeTruthy()
    expect(screen.queryByText('Both teams need drafted Pokémon.')).toBeNull()
  })

  it('keeps secondary tools available from More and selects deep links', async () => {
    nav.search = 'tab=moves'
    renderPage()
    expect(await screen.findByRole('tab', { name: 'Pokémon & moves', selected: true })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' })
    const speed = await screen.findByRole('menuitem', { name: 'Speed tiers' })
    expect(screen.getAllByRole('menuitem')).toHaveLength(5)
    fireEvent.click(speed)
    expect(await screen.findByRole('tab', { name: 'Speed tiers', selected: true })).toBeTruthy()
  })

  it('a failed load shows an error with Retry, and Retry loads the draft', async () => {
    getDraftState.mockRejectedValueOnce(new Error('network down'))
    renderPage()
    await screen.findByText('Failed to load draft')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByRole('tab', { name: 'Matchup doc' })
    expect(getDraftState).toHaveBeenCalledTimes(2)
  })

  it('honours ?team= and ?opponent=', async () => {
    nav.search = 'team=t3&opponent=t1'
    renderPage()
    await screen.findByRole('tab', { name: 'Matchup doc' })
    fireEvent.click(screen.getByText('Change'))
    await waitFor(() => expect(selected('Your team')).toBe('Charlie'))
    expect(selected('Opponent')).toBe('Alpha')
  })
})

describe('tools that load with their tab', () => {
  const rosters = [
    { id: 'p1', teamId: 't1', pokemonId: '445', pokemonName: 'Garchomp' },
    { id: 'p2', teamId: 't2', pokemonId: '727', pokemonName: 'Incineroar' },
  ]
  const loadPicks = async () => rosters
  const open = async () => {
    nav.search = 'team=t1&opponent=t2'
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PrepWorkspace teams={[{ id: 't1', name: 'Alpha' }, { id: 't2', name: 'Bravo' }]} storeKey="prep:l1:user_a" loadPicks={loadPicks} basePath="/prep" needTeamsText="" />
      </QueryClientProvider>,
    )
    await screen.findByText('Matchup overview')
  }
  const go = async (name: string) => {
    fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name }))
  }
  beforeEach(() => { localStorage.clear() })

  it('Practice mounts when opened and then keeps its state behind other tabs', async () => {
    await open()
    expect(screen.queryByText(/^Practice · Turn/)).toBeNull()
    await go('Practice')
    expect(await screen.findByText(/^Practice · Turn 1/, {}, TAB_CODE)).toBeVisible()
    await go('Speed tiers')
    expect(await screen.findByRole('tab', { name: 'Speed tiers', selected: true })).toBeTruthy()
    expect(screen.getByText(/^Practice · Turn 1/)).toBeInTheDocument()
  })

  it.each([[true, 1], [false, 0]])('notes saved on this device with dirty=%s mount their tab at once: %i', async (dirty, count) => {
    localStorage.setItem('prep:l1:user_a:practice:t1:t2', JSON.stringify({ book: { value: { field: ['', '', '', ''], actions: [{}, {}, {}, {}], history: [], note: 'x' } }, version: 1, dirty }))
    await open()
    if (count) expect(await screen.findByText(/^Practice · Turn/, {}, TAB_CODE)).toBeInTheDocument()
    else expect(screen.queryByText(/^Practice · Turn/)).toBeNull()
  })
})

describe('switching account while the workspace stays open on the same matchup', () => {
  const teams = [{ id: 't1', name: 'Alpha' }, { id: 't2', name: 'Bravo' }]
  const rosters = [
    { id: 'p1', teamId: 't1', pokemonId: '445', pokemonName: 'Garchomp' },
    { id: 'p2', teamId: 't2', pokemonId: '727', pokemonName: 'Incineroar' },
  ]
  const loadPicks = async () => rosters
  const client = new QueryClient()
  const as = (user: string) => (
    <QueryClientProvider client={client}>
      <PrepWorkspace teams={teams} storeKey={`prep:l1:${user}`} loadPicks={loadPicks} basePath="/prep" needTeamsText="" />
    </QueryClientProvider>
  )
  const SECRET = 'Garchomp @ Secret of A'
  const visiblePanel = () => within(document.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]')!)
  const open = (title: RegExp) => {
    const button = visiblePanel().getByRole('button', { name: title })
    if (button.getAttribute('aria-expanded') === 'false') fireEvent.click(button)
  }
  const type = (field: HTMLElement) => {
    fireEvent.change(field, { target: { value: SECRET } })
    expect(field).toHaveValue(SECRET)
  }
  const teamPaste = () => { open(/^Show paste/); return visiblePanel().getByLabelText('My team (Showdown) paste') }
  const importBox = () => { open(/^Import paste/); return visiblePanel().getByLabelText('Showdown team') }
  const rentalBox = () => visiblePanel().getByLabelText(/Rental Team code/)

  beforeEach(() => { localStorage.clear() })

  it.each([
    ['edited team on the Matchup doc', 'doc', teamPaste],
    ['edited team on Game notes', 'games', teamPaste],
    ['edited team on Build', 'build', teamPaste],
    ['import text on Build', 'build', importBox],
    ['unsaved Rental Team code on Build', 'build', rentalBox],
  ])('the next account never sees the %s', async (_, tab, field) => {
    nav.search = `team=t1&opponent=t2&tab=${tab}`
    const { rerender } = render(as('user_a'))
    // The tab's own code loads when it opens.
    await waitFor(() => { expect(visiblePanel().getByText('My team (Showdown)')).toBeTruthy(); field() }, TAB_CODE)
    type(field())
    rerender(as('user_a'))
    expect(field()).toHaveValue(SECRET) // an ordinary re-render keeps the edit

    rerender(as('user_b'))
    expect(field()).not.toHaveValue(SECRET)
    expect(document.body.innerHTML).not.toContain('Secret of A')
  })
})
