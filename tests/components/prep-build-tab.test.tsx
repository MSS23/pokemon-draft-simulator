/**
 * Matchup Prep Build tab: choose up to 6 (star 4), edit a set (persists per matchup),
 * and the Calc tab picks the Build set up as its default for my side.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
vi.mock('@/lib/pokemon-api', () => ({ loadPrepData: async () => prep }))

const entry = (name: string, types: string[], s: number[], abilities: string[]) => ({
  name, types: types.map(t => ({ name: t })), abilities,
  stats: { hp: s[0], attack: s[1], defense: s[2], specialAttack: s[3], specialDefense: s[4], speed: s[5] },
})
const DEX: [string, ReturnType<typeof entry>][] = [
  ['727', entry('incineroar', ['fire', 'dark'], [95, 115, 90, 80, 90, 60], ['Blaze', 'Intimidate'])],
  ['445', entry('garchomp', ['dragon', 'ground'], [108, 130, 95, 80, 85, 102], ['Sand Veil', 'Rough Skin'])],
  ['748', entry('toxapex', ['poison', 'water'], [50, 63, 152, 53, 142, 35], ['Merciless', 'Limber', 'Regenerator'])],
  ['977', entry('dondozo', ['water'], [150, 100, 115, 65, 65, 35], ['Unaware', 'Oblivious', 'Water Veil'])],
  ['248', entry('tyranitar', ['rock', 'dark'], [100, 134, 110, 95, 100, 61], ['Sand Stream', 'Unnerve'])],
  ['473', entry('mamoswine', ['ice', 'ground'], [110, 130, 80, 70, 60, 80], ['Oblivious', 'Snow Cloak', 'Thick Fat'])],
  ['763', entry('tsareena', ['grass'], [72, 120, 98, 50, 98, 72], ['Leaf Guard', 'Queenly Majesty', 'Sweet Veil'])],
]
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: new Map(DEX) }) }))

import { PrepWorkspace, type PrepPick } from '@/components/prep/PrepWorkspace'

const MINE = ['727', '445', '977', '248', '473', '763', '748']
const picks: PrepPick[] = [
  ...MINE.map((id, i) => ({ id: `m${i}`, teamId: 'me', pokemonId: id, pokemonName: DEX.find(d => d[0] === id)![1].name })),
  { id: 'o1', teamId: 'them', pokemonId: '748', pokemonName: 'toxapex' },
]
const loadPicks = async () => picks
const teams = [{ id: 'me', name: 'Mine' }, { id: 'them', name: 'Theirs' }]

const renderTab = (tab: string) => {
  nav.search = `tab=${tab}`
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PrepWorkspace teams={teams} myTeamId="me" storeKey="prep:test" loadPicks={loadPicks} basePath="/x" needTeamsText="Need teams" />
    </QueryClientProvider>,
  )
}

const bring = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Bring ${name}` }))
const star = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Likely bring: ${name}` }))
const stored = () => JSON.parse(localStorage.getItem('prep:test:build:me:them') ?? 'null')

// A tab's module loads with its first use.
configure({ asyncUtilTimeout: 10_000 })
vi.setConfig({ testTimeout: 20_000 })

describe('Prep Build tab', () => {
  beforeEach(() => localStorage.clear())

  it('sits right after Matchup doc', async () => {
    renderTab('build')
    const tabs = await screen.findAllByRole('tab')
    // The compact labels are shorter, but the accessible names and order are shared.
    expect(tabs[0]).toHaveAccessibleName('Matchup doc')
    expect(tabs[1]).toHaveAccessibleName('Build')
  })

  it('chooses up to 6 and blocks a 7th with a message', async () => {
    renderTab('build')
    await screen.findByRole('button', { name: 'Bring Incineroar' })
    for (const n of ['Incineroar', 'Garchomp', 'Dondozo', 'Tyranitar', 'Mamoswine', 'Tsareena']) bring(n)
    bring('Toxapex')
    expect(screen.getByRole('alert').textContent).toMatch(/You can bring 6/)
    expect(screen.getByRole('button', { name: 'Bring Toxapex' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByText('6/6 chosen · 0/4 likely')).toBeTruthy()
    await waitFor(() => expect(stored().chosen).toHaveLength(6))
  })

  it('Edit set on a chosen Pokémon opens its editor and goes to it', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    renderTab('build')
    await screen.findByRole('button', { name: 'Bring Incineroar' })
    expect(screen.queryByRole('button', { name: 'Edit set: Incineroar' })).toBeNull()
    bring('Incineroar')
    const editor = document.querySelector<HTMLElement>('[data-set-editor="incineroar"]')!
    const toggle = within(editor).getAllByRole('button')[0]
    expect(toggle).toHaveAttribute('aria-expanded', 'false') // closed below md
    fireEvent.click(screen.getByRole('button', { name: 'Edit set: Incineroar' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveFocus()
    expect(scroll.mock.contexts).toContain(editor)
    fireEvent.click(screen.getByRole('button', { name: 'Edit set: Incineroar' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'true') // a second tap never closes it
  })

  it('caps the likely bring at 4', async () => {
    renderTab('build')
    await screen.findByRole('button', { name: 'Bring Incineroar' })
    const five = ['Incineroar', 'Garchomp', 'Dondozo', 'Tyranitar', 'Mamoswine']
    for (const n of five) bring(n)
    for (const n of five) star(n)
    expect(screen.getByRole('alert').textContent).toMatch(/Only 4/)
    expect(screen.getByText('5/6 chosen · 4/4 likely')).toBeTruthy()
  })

  it('an edited set persists, and the Calc tab uses it for my side', async () => {
    const first = renderTab('build')
    await screen.findByRole('button', { name: 'Bring Incineroar' })
    bring('Incineroar')
    const editor = document.querySelector('[data-set-editor="incineroar"]') as HTMLElement
    fireEvent.click(within(editor).getAllByRole('button')[0]) // open (closed below md)
    const stats = within(editor).getByText(/Edit Stat Points/)
    expect(stats.closest('details')).not.toHaveAttribute('open')
    expect(within(editor).getByRole('button', { name: /converter/ })).toBeVisible()
    fireEvent.click(stats)
    expect(stats.closest('details')).toHaveAttribute('open')
    fireEvent.change(within(editor).getByLabelText('Incineroar Atk Stat Points'), { target: { value: '40' } })
    fireEvent.change(within(editor).getByLabelText('Incineroar HP Stat Points'), { target: { value: '20' } })
    fireEvent.change(within(editor).getByLabelText('Ability'), { target: { value: 'Intimidate' } })
    fireEvent.change(within(editor).getByLabelText('Nature'), { target: { value: 'Adamant' } })
    expect((within(editor).getByLabelText('Incineroar Atk Stat Points') as HTMLInputElement).value).toBe('32') // capped
    expect(editor.querySelector('[data-invest-total]')!.textContent).toBe('52/66')
    await waitFor(() => expect(stored().sets.m0).toMatchObject({ invest: { atk: 32, hp: 20 }, ability: 'Intimidate', nature: 'Adamant' }))
    first.unmount()

    renderTab('calc')
    await screen.findByText(/From your Build/)
    expect((screen.getAllByLabelText('Atk Stat Points')[0] as HTMLInputElement).value).toBe('32')
    expect((screen.getAllByLabelText('HP Stat Points')[0] as HTMLInputElement).value).toBe('20')
  })

  it('shows a soft warning for a move outside the known movepool, counted as "to check"', async () => {
    const id = 'knockoff'
    expect(prep.learnsets.incineroar.moves).not.toContain(id) // Champions data lacks Knock Off for Incineroar
    localStorage.setItem('prep:test:build:me:them', JSON.stringify({ v: 1, chosen: ['m0'], bring4: [], sets: {
      m0: { item: '', ability: 'Intimidate', nature: 'Careful', sp: { hp: 32, spd: 32 }, moves: ['fakeout', id] },
    } }))
    renderTab('build')
    await screen.findByText('1 to check') // appears once movepools load
    const editor = document.querySelector('[data-set-editor="incineroar"]') as HTMLElement
    expect(within(editor).getByText('1 to check')).toBeTruthy()
    expect(within(editor).queryByText(/to fix/)).toBeNull()
    fireEvent.click(within(editor).getAllByRole('button')[0])
    await within(editor).findByText("Knock Off isn't in its known movepool; check it's legal")
    const slot2 = within(editor).getByLabelText('Incineroar move 2') as HTMLSelectElement
    expect(slot2.options[slot2.selectedIndex].text).toBe('Knock Off')
  })

  it('applies one paste across tabs and preserves the team on an unmatched import', async () => {
    const first = renderTab('build')
    await screen.findByRole('button', { name: 'Bring Incineroar' })
    fireEvent.click(screen.getByRole('button', { name: /Import team/ }))
    const input = screen.getByLabelText('Showdown team export text')
    fireEvent.change(input, { target: { value: 'Incineroar @ Sitrus Berry\nAbility: Intimidate\n- Fake Out' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply team' }))
    expect(stored().chosen).toEqual(['m0'])
    expect(stored().sets.m0.item).toBe('Sitrus Berry')
    fireEvent.change(input, { target: { value: 'Pikachu @ Light Ball\n- Thunderbolt' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply team' }))
    expect(screen.getByText(/No matching sets/)).toBeVisible()
    expect(stored().chosen).toEqual(['m0'])
    first.unmount()
    const damage = renderTab('calc')
    await screen.findByText(/From your Build: Sitrus Berry/)
    damage.unmount()
    renderTab('games')
    fireEvent.click(await screen.findByText(/My team · 1/))
    expect(screen.getByText('Fake Out')).toBeVisible()
  })

  it('keeps linked moves and items when a spread is over budget', async () => {
    localStorage.setItem('prep:test:build:me:them', JSON.stringify({
      v: 2, statSystem: 'sp', chosen: ['m0'], bring4: [],
      sets: { m0: { item: 'Life Orb', moves: ['fakeout'], invest: { hp: 32, atk: 32, spe: 32 } } },
    }))
    const view = renderTab('calc')
    await screen.findByText('From your Build: Life Orb')
    expect(screen.getByText(/Over budget/)).toBeVisible()
    expect(screen.getAllByLabelText('Atk Stat Points')[0]).toHaveValue(0)
    view.unmount()
    renderTab('games')
    fireEvent.click(await screen.findByText(/My team · 1/))
    expect(screen.getByText('Fake Out')).toBeVisible()
    expect(screen.getByText('Check spread in Build')).toBeVisible()
  })

  it('tolerates corrupt storage', async () => {
    localStorage.setItem('prep:test:build:me:them', '{"v":9,"chosen":"x"}')
    renderTab('build')
    await screen.findByText('0/6 chosen · 0/4 likely')
  })
})
