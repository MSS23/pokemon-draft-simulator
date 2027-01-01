/**
 * Matchup Prep per format, through the workspace: the right movepool file, Build inputs,
 * Tera, and what the damage calc is given. Also where the league page finds its format.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { configure, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { DamageInput } from '@/lib/matchup-calc'

const dataDir = join(__dirname, '..', '..', 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8'))

const nav = vi.hoisted(() => ({ search: '', router: { replace: () => {}, push: () => {} } }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'league-1' }),
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(nav.search),
}))
vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
// League prep now mounts the opponent's Scouting section; it has its own tests.
vi.mock('@/components/prep/doc/OpponentScouting', () => ({ OpponentScouting: () => null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-a' } }) }))

const calcs = vi.hoisted(() => [] as DamageInput[])
vi.mock('@/lib/matchup-calc', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/matchup-calc')>()
  return { ...real, damageRange: (input: DamageInput) => { calcs.push(input); return real.damageRange(input) } }
})

const mock = vi.hoisted(() => {
  const entry = (name: string, types: string[], s: number[], abilities: string[]) => ({
    name, types: types.map(t => ({ name: t })), abilities,
    stats: { hp: s[0], attack: s[1], defense: s[2], specialAttack: s[3], specialDefense: s[4], speed: s[5] },
  })
  return {
    dex: new Map([
      ['445', entry('garchomp', ['dragon', 'ground'], [108, 130, 95, 80, 85, 102], ['Sand Veil', 'Rough Skin'])],
      ['94', entry('gengar', ['ghost', 'poison'], [60, 65, 60, 130, 75, 110], ['Cursed Body'])],
    ]),
    rows: [
      { id: 'm0', team_id: 'me', pokemon_id: '445', pokemon_name: 'garchomp', pick_order: 1, cost: 1 },
      { id: 'o0', team_id: 'them', pokemon_id: '94', pokemon_name: 'gengar', pick_order: 2, cost: 1 },
    ],
    teams: [{ id: 'me', name: 'Mine', ownerId: 'user-a' }, { id: 'them', name: 'Theirs', ownerId: 'user-b' }],
    draft: null as unknown,
    error: null as unknown,
  }
})
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: mock.dex }) }))
vi.mock('@/lib/supabase', () => {
  const q = {
    select: () => q, eq: () => q, in: () => q,
    maybeSingle: async () => ({ data: mock.draft, error: mock.error }),
    order: async () => ({ data: mock.rows, error: null }),
  }
  return { supabase: { from: () => q } }
})
vi.mock('@/lib/league-service', () => ({
  LeagueService: {
    getLeague: async () => ({ id: 'league-1', draftId: 'draft-1', name: 'L', teams: mock.teams, currentWeek: 1, totalWeeks: 1 }),
    getFullSchedule: async () => [],
  },
}))

import LeaguePrepPage from '@/app/league/[id]/prep/page'
import { PrepWorkspace, type PrepPick } from '@/components/prep/PrepWorkspace'
import { usePrepData } from '@/hooks/usePrepData'
import { getPrepRules } from '@/lib/prep/format-rules'

const picks: PrepPick[] = mock.rows.map(p => ({ id: p.id, teamId: p.team_id, pokemonId: p.pokemon_id, pokemonName: p.pokemon_name }))
const loadPicks = async () => picks
const renderWithQuery = (ui: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)
const renderTab = (formatId: string | null, tab: string) => {
  nav.search = `tab=${tab}`
  return renderWithQuery(
    <PrepWorkspace formatId={formatId} teams={mock.teams} myTeamId="me" storeKey="prep:fmt" loadPicks={loadPicks} basePath="/x" needTeamsText="-" />,
  )
}

let fetched: string[]
beforeEach(() => {
  localStorage.clear()
  calcs.length = 0
  fetched = []
  nav.search = ''
  mock.draft = null
  mock.error = null
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    fetched.push(url)
    return { ok: true, json: async () => JSON.parse(readFileSync(join(dataDir, url.replace('/data/', '')), 'utf8')) }
  }))
})
afterEach(() => vi.unstubAllGlobals())

// A tab's module loads with its first use.
configure({ asyncUtilTimeout: 10_000 })
vi.setConfig({ testTimeout: 20_000 })

describe('usePrepData', () => {
  const hook = (enabled: boolean, formatId: string | null) => {
    const client = new QueryClient()
    return renderHook(() => usePrepData(enabled, getPrepRules(formatId).dataSource), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
  }

  it.each([
    ['vgc-reg-md', 'champions'], ['vgc-reg-h', 'gen9'], ['gen9-ou', 'gen9'], ['gen6-ou', 'gen6'], [null, 'champions'],
  ])('%s loads only the %s file', async (formatId, source) => {
    const { result } = hook(true, formatId)
    await waitFor(() => expect(result.current.data).not.toBeNull())
    expect(fetched.filter(u => u.includes('/prep_'))).toEqual([`/data/prep_${manifest.prepData[source]}.json`])
  })

  it('loads nothing while disabled', () => {
    hook(false, 'vgc-reg-h')
    expect(fetched).toEqual([])
  })
})

describe('Build tab', () => {
  const openGarchomp = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Bring Garchomp' }))
    const editor = document.querySelector('[data-set-editor="garchomp"]') as HTMLElement
    fireEvent.click(within(editor).getAllByRole('button')[0]) // closed below md
    return within(editor)
  }

  it('vgc-reg-h: EV inputs (0-252, step 4), a Tera Type select and the format label', async () => {
    renderTab('vgc-reg-h', 'build')
    const editor = await openGarchomp()
    expect(screen.getByText('VGC 2024 Regulation H')).toBeTruthy()
    const spe = editor.getByLabelText('Garchomp Spe EVs') as HTMLInputElement
    expect([spe.max, spe.step]).toEqual(['252', '4'])
    fireEvent.change(spe, { target: { value: '300' } })
    expect(spe.value).toBe('252')
    expect(editor.getByText('252/510')).toBeTruthy()
    expect(editor.getByText('154')).toBeTruthy()
    fireEvent.change(editor.getByLabelText('Tera Type'), { target: { value: 'Steel' } })
    await waitFor(() => expect(JSON.parse(localStorage.getItem('prep:fmt:build:me:them')!))
      .toMatchObject({ v: 2, statSystem: 'ev', sets: { m0: { invest: { spe: 252 }, tera: 'Steel' } } }))
    expect(document.body.textContent).not.toMatch(/Stat Points|Champions/)
  })

  it('vgc-reg-md: Stat Point inputs (0-32) and no Tera Type', async () => {
    renderTab('vgc-reg-md', 'build')
    const editor = await openGarchomp()
    expect((editor.getByLabelText('Garchomp Spe Stat Points') as HTMLInputElement).max).toBe('32')
    expect(editor.getByText('0/66')).toBeTruthy()
    expect(editor.queryByLabelText('Tera Type')).toBeNull()
  })

  it('exports native SP and warns when a Showdown conversion exceeds 510 EVs', async () => {
    renderTab('vgc-reg-md', 'build')
    const editor = await openGarchomp()
    for (const [stat, value] of [['HP', '2'], ['Atk', '32'], ['Spe', '32']]) {
      fireEvent.change(editor.getByLabelText(`Garchomp ${stat} Stat Points`), { target: { value } })
    }
    fireEvent.click(screen.getByRole('button', { name: /Export paste/ }))
    const output = screen.getByLabelText('Exported team') as HTMLTextAreaElement
    expect(output.value).toContain('SPs: 2 HP / 32 Atk / 32 Spe')
    fireEvent.click(screen.getByRole('button', { name: 'Showdown EVs' }))
    expect(screen.getByText(/exceeds the EV limits/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Copy to clipboard' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Stat Points' }))
    expect(screen.getByRole('button', { name: 'Copy to clipboard' })).toBeEnabled()
  })

  it('a Stat Point build shown as EVs is not rewritten, and only a spread edit replaces it', async () => {
    const KEY = 'prep:fmt:build:me:them'
    const invest = { hp: 2, atk: 32, spe: 32 }
    const raw = JSON.stringify({ v: 2, statSystem: 'sp', chosen: ['m0'], bring4: [], sets: { m0: { item: '', ability: 'Rough Skin', nature: 'Jolly', invest, moves: [] } } })
    localStorage.setItem(KEY, raw)
    const stored = () => JSON.parse(localStorage.getItem(KEY)!)
    renderTab('gen9-ou', 'build')
    const hp = async () => (await screen.findByLabelText('Garchomp HP EVs')) as HTMLInputElement
    await screen.findByRole('button', { name: 'Bring Garchomp' })
    fireEvent.click(within(document.querySelector('[data-set-editor="garchomp"]') as HTMLElement).getAllByRole('button')[0])
    expect((await hp()).value).toBe('4')
    expect(localStorage.getItem(KEY)).toBe(raw)
    fireEvent.click(screen.getByRole('button', { name: 'Likely bring: Garchomp' }))
    await waitFor(() => expect(stored().bring4).toEqual(['m0']))
    expect(stored().sets.m0.original).toEqual({ statSystem: 'sp', invest })
    fireEvent.change(await hp(), { target: { value: '0' } })
    await waitFor(() => expect(stored().sets.m0.invest.hp).toBe(0))
    expect(stored().sets.m0.original).toBeUndefined()
  })
})

describe('Damage calc tab', () => {
  it('gen6-ou: gen 6, level 100, EVs, no spread or Tera controls, Gen 6 abilities', async () => {
    renderTab('gen6-ou', 'calc')
    await screen.findByText(/Level 100, EVs and IVs 31, no Tera/)
    expect(calcs.length).toBeGreaterThan(0)
    for (const c of calcs) expect(c).toMatchObject({ gen: 6, level: 100, spread: false })
    expect(calcs[0].attacker).toMatchObject({ evs: { atk: 252, spe: 252, hp: 4 }, teraType: undefined })
    expect(calcs[0].defender.ability).toBe('Levitate')
    expect(screen.queryByText(/Spread in doubles/)).toBeNull()
    expect(screen.queryByLabelText('Terastallized')).toBeNull()
  })

  it('vgc-reg-h: gen 9, level 50, and Tera reaches the calc once chosen', async () => {
    renderTab('vgc-reg-h', 'calc')
    await screen.findByText(/Level 50, EVs and IVs 31, Tera allowed/)
    expect(calcs.length).toBeGreaterThan(0)
    expect(calcs.every(c => c.gen === 9 && c.level === 50 && !c.attacker.teraType)).toBe(true)
    fireEvent.change(screen.getAllByLabelText('Terastallized')[0], { target: { value: 'Ground' } })
    await waitFor(() => expect(calcs.some(c => c.attacker.teraType === 'Ground')).toBe(true))
    expect(screen.getByText(/Spread in doubles/)).toBeTruthy()
  })

  it('Tera Blast takes the Tera type and the higher attacking stat', async () => {
    renderTab('gen9-ou', 'calc')
    await screen.findByText(/Level 100, EVs and IVs 31, Tera allowed/)
    fireEvent.change(screen.getByLabelText('Move'), { target: { value: 'terablast' } })
    fireEvent.change(screen.getAllByLabelText('Terastallized')[0], { target: { value: 'Fire' } })
    await waitFor(() => expect(calcs.some(c => c.moveType === 'fire' && c.category === 'Physical' && c.power === 80)).toBe(true))
  })

  it('vgc-reg-md: Stat Points reach the calc as EVs, with no Tera control', async () => {
    renderTab('vgc-reg-md', 'calc')
    await screen.findByText(/Level 50, Champions Stat Points, no Tera/)
    expect(calcs[0]).toMatchObject({ gen: 9, level: 50, attacker: { evs: { atk: 252, spe: 252, hp: 12 } } })
    expect(screen.queryByLabelText('Terastallized')).toBeNull()
  })
})

describe('/league/[id]/prep format', () => {
  const badge = async () => {
    renderWithQuery(<LeaguePrepPage />)
    return (await screen.findByText('Format')).parentElement!.textContent
  }

  it('comes from the settings of the league\'s draft', async () => {
    mock.draft = { settings: { formatId: 'gen6-ou' }, ruleset: 'vgc-reg-h' }
    expect(await badge()).toContain('Gen 6 OverUsed')
    expect(JSON.parse(localStorage.getItem('prep:league-1:snapshot')!).formatId).toBe('gen6-ou')
  })

  it('uses the saved format when the draft cannot be read', async () => {
    localStorage.setItem('prep:league-1:snapshot', JSON.stringify({
      league: { id: 'league-1', draftId: 'draft-1', name: 'L', teams: mock.teams, currentWeek: 1, totalWeeks: 1 },
      schedule: [], userId: 'user-a', formatId: 'vgc-reg-i',
    }))
    mock.error = new Error('network down')
    expect(await badge()).toContain('VGC 2025 Regulation I')
  })

  it('a custom pool says which rules it uses', async () => {
    mock.draft = { settings: { formatId: 'custom' }, ruleset: 'custom' }
    expect(await badge()).toContain('Custom format (Champions rules)')
  })
})
