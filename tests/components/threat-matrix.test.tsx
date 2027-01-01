/** Threat matrix, pinned calcs and trainer info inside the real prep workspace, across an account switch. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configure, act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const dataDir = join(__dirname, '..', '..', 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8'))
const prep = JSON.parse(readFileSync(join(dataDir, `prep_${manifest.prepDataHash}.json`), 'utf8'))

const nav = vi.hoisted(() => ({ search: '' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}))
vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true, useIsMobile: () => false }))
vi.mock('@/lib/pokemon-api', () => ({ loadPrepData: async () => prep }))
const entry = (name: string, types: string[], s: number[], abilities: string[]) => ({
  name, types: types.map(t => ({ name: t })), abilities,
  stats: { hp: s[0], attack: s[1], defense: s[2], specialAttack: s[3], specialDefense: s[4], speed: s[5] },
})
const DEX = [
  ['727', entry('incineroar', ['fire', 'dark'], [95, 115, 90, 80, 90, 60], ['Blaze', 'Intimidate'])],
  ['445', entry('garchomp', ['dragon', 'ground'], [108, 130, 95, 80, 85, 102], ['Sand Veil', 'Rough Skin'])],
  ['763', entry('tsareena', ['grass'], [72, 120, 98, 50, 98, 72], ['Leaf Guard', 'Queenly Majesty', 'Sweet Veil'])],
  ['248', entry('tyranitar', ['rock', 'dark'], [100, 134, 110, 95, 100, 61], ['Sand Stream', 'Unnerve'])],
] as const
const index = { data: new Map(DEX) }
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => index }))
import { PrepWorkspace, type PrepPick } from '@/components/prep/PrepWorkspace'

vi.stubGlobal('localStorage', new Storage())
const picks: PrepPick[] = [
  { id: 'm1', teamId: 'me', pokemonId: '727', pokemonName: 'incineroar' },
  { id: 'm2', teamId: 'me', pokemonId: '445', pokemonName: 'garchomp' },
  { id: 'o1', teamId: 'them', pokemonId: '763', pokemonName: 'tsareena' },
  { id: 'o2', teamId: 'them', pokemonId: '248', pokemonName: 'tyranitar' },
]
const loadPicks = async () => picks
const teams = [{ id: 'me', name: 'Mine' }, { id: 'them', name: 'Theirs' }]
const client = new QueryClient()
const ui = (user: string) => (
  <QueryClientProvider client={client}>
    <PrepWorkspace teams={teams} myTeamId="me" storeKey={`prep:l1:${user}`} loadPicks={loadPicks} basePath="/x" needTeamsText="Need teams" />
  </QueryClientProvider>
)
const open = (tab: string, user = 'user_a') => { nav.search = `tab=${tab}`; return render(ui(user)) }
const cell = (name: RegExp) => screen.getByRole('button', { name })
const matrixRows = () => within(screen.getByRole('table', { name: 'Threat matrix' })).getAllByRole('rowheader').map(r => r.textContent)

beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline'))))
afterEach(() => { cleanup(); localStorage.clear() })

// A tab's module loads with its first use.
configure({ asyncUtilTimeout: 10_000 })
vi.setConfig({ testTimeout: 20_000 })

describe('threat matrix', () => {
  it('shows every pair, then only my Build once there is one, with a toggle back', async () => {
    const first = open('doc')
    await screen.findByRole('table', { name: 'Threat matrix' })
    expect(matrixRows()).toEqual(['Incineroar', 'Garchomp'])
    expect(document.querySelectorAll('[data-threat-cell]')).toHaveLength(4)
    first.unmount()
    localStorage.setItem('prep:l1:user_a:build:me:them', JSON.stringify({ v: 2, statSystem: 'sp', chosen: ['m2'], bring4: [], sets: {} }))
    open('doc')
    await screen.findByRole('table', { name: 'Threat matrix' })
    expect(matrixRows()).toEqual(['Garchomp'])
    fireEvent.click(screen.getByRole('button', { name: 'Full Roster' }))
    expect(matrixRows()).toEqual(['Incineroar', 'Garchomp'])
  })

  it('first tap opens the pair, the next taps cycle my rating, and the note is kept', async () => {
    const first = open('doc')
    await screen.findByRole('table', { name: 'Threat matrix' })
    fireEvent.click(cell(/^Incineroar into Tsareena: Even, automatic/))
    fireEvent.click(cell(/^Incineroar into Tsareena/))
    fireEvent.click(cell(/^Incineroar into Tsareena: Good \(Favoured\), your rating/))
    expect(cell(/^Incineroar into Tsareena: Even, your rating/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Watch Trop Kick' } })
    fireEvent.click(within(screen.getByRole('group', { name: 'Your rating' })).getByRole('button', { name: 'No answer' }))
    first.unmount()
    open('doc')
    expect(await screen.findByRole('button', { name: 'Incineroar into Tsareena: No answer, your rating, note' })).toBeInTheDocument()
  })
})

describe('pinned calcs', () => {
  it('pins the shown calc to the pair, then shows it on the Build card and in the matrix', async () => {
    localStorage.setItem('prep:l1:user_a:build:me:them', JSON.stringify({ v: 2, statSystem: 'sp', chosen: ['m1'], bring4: [], sets: {} }))
    const calc = open('calc')
    const button = await screen.findByRole('button', { name: 'Pin to matchup' })
    for (const move of ['flareblitz', 'darkestlariat', 'throatchop']) {
      fireEvent.change(screen.getByLabelText(/^Move/), { target: { value: move } })
      fireEvent.click(screen.getByRole('button', { name: 'Pin to matchup' }))
    }
    expect(button).toBeDisabled()
    calc.unmount()

    const build = open('build')
    const card = await screen.findByText('Pinned calcs').then(el => el.closest<HTMLElement>('[data-pinned-calcs]')!)
    expect(within(card).getAllByRole('listitem')).toHaveLength(2)
    expect(card).toHaveTextContent(/Incineroar Flare Blitz vs Tsareena: [\d.]+%–[\d.]+% \((Guaranteed|Possible) \d?[OH]H?KO\)/)
    fireEvent.click(within(card).getByRole('button', { name: '+1 more' }))
    expect(within(card).getAllByRole('listitem')).toHaveLength(3)
    build.unmount()

    open('doc')
    fireEvent.click(await screen.findByRole('button', { name: /^Incineroar into Tsareena: .*3 pinned$/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Unpin Incineroar Flare Blitz/ }))
    expect(cell(/^Incineroar into Tsareena: .*2 pinned$/)).toBeInTheDocument()
  })

  it('offers no pin for two of my own Pokemon', async () => {
    open('calc')
    await screen.findByRole('button', { name: 'Pin to matchup' })
    fireEvent.change(screen.getByLabelText('Defender'), { target: { value: 'm2' } })
    expect(screen.queryByRole('button', { name: 'Pin to matchup' })).toBeNull()
  })
})

describe('in-place account switch', () => {
  it('closes the open pair and shows the next account none of my ratings, notes or trainer info', async () => {
    const { rerender } = open('doc')
    await screen.findByRole('table', { name: 'Threat matrix' })
    fireEvent.click(cell(/^Garchomp into Tyranitar/))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'secret plan' } })
    await act(async () => rerender(ui('user_b')))
    expect(screen.queryByLabelText('Note')).toBeNull()
    fireEvent.click(cell(/^Garchomp into Tyranitar: [\w ()]+, automatic$/))
    expect(screen.getByLabelText('Note')).toHaveValue('')
    await act(async () => rerender(ui('user_a')))
    expect(cell(/^Garchomp into Tyranitar: [\w ()]+, automatic, note$/)).toBeInTheDocument()
  })

  it('trainer info belongs to the account, not the league or matchup', async () => {
    const { rerender } = open('build')
    fireEvent.change(await screen.findByLabelText('Player name'), { target: { value: 'Ash K' } })
    await act(async () => rerender(ui('user_b')))
    expect(screen.getByLabelText('Player name')).toHaveValue('')
    await act(async () => rerender(ui('user_a')))
    expect(screen.getByLabelText('Player name')).toHaveValue('Ash K')
    expect(localStorage.getItem('prep:account:user_a:trainer')).toContain('Ash K')
    expect(localStorage.getItem('prep:account:user_b:trainer') ?? '').not.toContain('Ash')
  })
})
