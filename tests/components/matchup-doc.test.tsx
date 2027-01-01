/**
 * Matchup doc (first Matchup Prep tab): render with two small teams, the load
 * and error states, and private notes kept per matchup.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { MatchupDoc, type MatchupDocProps } from '@/components/prep/doc/MatchupDoc'
import { useMatchupNotes } from '@/components/prep/doc/useMatchupNotes'
import { HitChips } from '@/components/prep/doc/HitChips'
import { EMPTY_THREATS } from '@/lib/prep/threat-matrix'
import type { PrepData, PrepMon, PrepMove } from '@/lib/prep/types'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
// The other agent's Scouting section: only whether and how the doc mounts it is under test here.
vi.mock('@/components/prep/doc/OpponentScouting', () => ({
  OpponentScouting: (p: { leagueId: string; opponentTeamId: string; opponentName: string }) => <p data-scouting>{`${p.leagueId}/${p.opponentTeamId}/${p.opponentName}`}</p>,
}))
// md and up (true) or a phone (false): drives every CollapsibleBlock and the ladder cap.
const media = vi.hoisted(() => ({ desktop: true }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => media.desktop, useIsMobile: () => !media.desktop }))

const mv = (name: string, type: string, category: PrepMove['category'], basePower: number, extra: Partial<PrepMove> = {}): PrepMove => ({
  name, type, category, basePower, accuracy: 100, priority: 0, spread: false, contact: false, shortDesc: `${name} does a thing.`, ...extra,
})

const moveList = ['Swords Dance', 'Nasty Plot', 'Calm Mind', 'Dragon Dance', 'Bulk Up', 'Quiver Dance', 'Shell Smash', 'Belly Drum']
const data: PrepData = {
  version: 1,
  moves: {
    icebeam: mv('Ice Beam', 'Ice', 'Special', 90),
    earthquake: mv('Earthquake', 'Ground', 'Physical', 100),
    flamethrower: mv('Flamethrower', 'Fire', 'Special', 90),
    fakeout: mv('Fake Out', 'Normal', 'Physical', 40, { priority: 3 }),
    tailwind: mv('Tailwind', 'Flying', 'Status', 0),
    ...Object.fromEntries(moveList.map(n => [n.toLowerCase().replace(/ /g, ''), mv(n, 'Normal', 'Status', 0)])),
  },
  learnsets: {
    garchomp: { from: 'champions', sdId: 'garchomp', moves: ['earthquake', 'flamethrower'] },
    weavile: { from: 'champions', sdId: 'weavile', moves: ['icebeam', 'fakeout', 'tailwind', ...moveList.map(n => n.toLowerCase().replace(/ /g, ''))] },
  },
  unresolved: [],
  unknownMoves: [],
}

const mon = (name: string, types: string[], spe: number, abilities: string[] = []): PrepMon => ({
  pickId: `p-${name}`, pokemonId: name, name, types, abilities, stats: { hp: 80, atk: 90, def: 70, spa: 60, spd: 70, spe },
})
const garchomp = mon('garchomp', ['dragon', 'ground'], 102, ['Sand Veil', 'Rough Skin'])
const arcanine = mon('arcanine', ['fire'], 95, ['Intimidate'])
const weavile = mon('weavile', ['dark', 'ice'], 125, ['Pressure'])
const rotom = mon('rotom-wash', ['electric', 'water'], 86, ['Levitate'])

const props = (over: Partial<MatchupDocProps> = {}): MatchupDocProps => ({
  myTeam: { id: 't1', name: 'Alpha', colorIndex: 0 },
  opponent: { id: 't2', name: 'Bravo', colorIndex: 1 },
  mine: [garchomp, arcanine],
  theirs: [weavile, rotom],
  costs: new Map([['p-garchomp', 18]]),
  data,
  storeKey: 'prep:l1:u1',
  threats: { book: EMPTY_THREATS, sync: { cached: false, status: 'memory', resolve: () => {}, retry: async () => {} }, patch: () => {}, pin: () => {}, unpin: () => {} },
  ...over,
})

beforeEach(() => { localStorage.clear(); media.desktop = true })

describe('MatchupDoc', () => {
  it('renders every section for two small teams', () => {
    render(<MatchupDoc {...props()} />)
    const nav = screen.getByRole('navigation', { name: 'Matchup doc sections' })
    expect(within(nav).getAllByRole('link').map(a => a.textContent)).toEqual(['Rosters', 'Types', 'Speed', 'Utility', 'Their moves', 'Matrix', 'Threats', 'Notes'])
    for (const id of ['doc-rosters', 'doc-types', 'doc-speed', 'doc-moves', 'doc-threats', 'doc-notes']) expect(document.getElementById(id)).toBeTruthy()

    const comparison = within(screen.getByRole('table', { name: 'Team comparison' }))
    expect(comparison.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Stat', 'Alpha', 'Bravo'])
    expect(comparison.getAllByRole('row').slice(1).map(row =>
      Array.from(row.children, cell => cell.textContent)
    )).toEqual([
      ['Avg Speed', '99', '106'],
      ['Avg BST', '469', '476'],
      ['Type holes', '0', '0'],
    ])

    // Rosters: one compact card per Pokemon with cost, Spe and BST; tapping opens the six stat bars.
    expect(document.querySelectorAll('[data-mon-card]').length).toBe(4)
    expect(screen.getByText('18 pts')).toBeTruthy()
    expect(screen.getAllByText('BST').length).toBe(4)
    const card = document.querySelector('[data-mon-card]') as HTMLElement
    expect(card.querySelectorAll('[data-stat-bar]').length).toBe(0)
    fireEvent.click(within(card).getByRole('button', { expanded: false }))
    expect([...card.querySelectorAll('[data-stat-bar]')].map(b => b.getAttribute('data-stat-bar'))).toEqual(['HP', 'Atk', 'Def', 'SpA', 'SpD', 'Spe'])

    // Types: summary line for the opponent.
    expect(document.querySelector('[data-weak-summary]')!.textContent).toMatch(/They are weak to: /)

    // Speed: both teams in one ladder, fastest first, with the toggles.
    const ladder = within(screen.getByRole('list', { name: 'Speed ladder' })).getAllByRole('listitem')
    expect(ladder[0].textContent).toContain('Weavile')
    expect(screen.getByRole('button', { name: 'Trick Room' })).toBeTruthy()

    // Their moves: open on desktop; Weavile's groups capped at 4 chips; Rotom has no movepool and says so.
    const weavileCard = document.querySelectorAll('[data-their-card]')[0] as HTMLElement
    const setup = weavileCard.querySelector('[data-move-group="Setup"]') as HTMLElement
    const chips = () => within(setup).getAllByRole('button').filter(b => !/more|fewer/i.test(b.textContent!))
    expect(chips().length).toBe(4)
    fireEvent.click(within(setup).getByRole('button', { name: '+4 more' }))
    expect(chips().length).toBe(8)
    // One chip per Pokemon, STAB first: Arcanine (STAB Fire) before Garchomp (Flamethrower, move only).
    const hitChips = [...weavileCard.querySelectorAll('[data-hitters] [data-hit-chip]')]
    expect(hitChips.map(c => c.textContent)).toEqual(['ArcanineSTAB', 'GarchompFlamethrower'])
    expect(hitChips.map(c => c.getAttribute('data-hit-chip'))).toEqual(['stab', 'move'])
    expect([...weavileCard.querySelectorAll('[data-threatens] [data-hit-chip]')].map(c => c.textContent)).toEqual(['GarchompSTAB'])
    expect(screen.getByText(/No movepool data for Rotom-Wash/)).toBeTruthy()

    // Tap a chip: its description shows without hover.
    fireEvent.click(within(weavileCard).getAllByRole('button', { name: 'Fake Out' })[0])
    expect(within(weavileCard).getByRole('status').textContent).toContain('Fake Out does a thing.')

    // Threats at a glance + notes copy.
    expect(document.querySelector('[data-worries]')!.textContent).toContain('No Pokémon of yours is hit by STAB from 3 or more of theirs.')
    expect(screen.getAllByText(/Saved in this browser only/)).toHaveLength(2)
  })

  it('a movepool error still renders rosters, types and speed', () => {
    render(<MatchupDoc {...props({ data: null, prepError: new Error('offline') })} />)
    expect(screen.getByText(/Movepools could not load/)).toBeTruthy()
    expect(document.querySelectorAll('[data-mon-card]').length).toBe(4)
    expect(document.querySelector('[data-weak-summary]')).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Speed ladder' })).toBeTruthy()
  })

  it('shows loading text while movepools load', () => {
    render(<MatchupDoc {...props({ data: null })} />)
    expect(screen.getByText('Loading movepools…')).toBeTruthy()
  })

  it('a team with no picks gets a clear message, and missing stats do not throw', () => {
    render(<MatchupDoc {...props({ theirs: [], mine: [{ ...garchomp, stats: null }] })} />)
    expect(screen.getAllByText('Bravo has no drafted Pokémon yet.').length).toBeGreaterThan(0)
    expect(screen.getByText('Base stats unavailable for this Pokémon.')).toBeTruthy()
    const comparison = within(screen.getByRole('table', { name: 'Team comparison' }))
    expect(comparison.getAllByRole('cell').map(cell => cell.textContent)).toEqual(['–', '–', '–', '–', '0', '–'])
  })

  it('restores speed settings and private notes for the signed-in matchup', async () => {
    const prefix = 'prep:l1:user_abc'
    const records = new Map<string, unknown>([
      [prefix + ':doc-notes:t1:t2', { plan: 'Use screens', leads: 'Rotom', mons: {} }],
      [prefix + ':speed', { trickRoom: true }],
    ])
    vi.stubGlobal('fetch', async (url: string) => {
      const key = new URL(url, 'https://example.org').searchParams.get('key')!
      return Response.json({ book: { value: records.get(key) }, version: 1 })
    })
    try {
      render(<MatchupDoc {...props({ storeKey: prefix })} />)
      expect(await screen.findByDisplayValue('Use screens')).toBeTruthy()
      expect(screen.getByDisplayValue('Rotom')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Trick Room' }).getAttribute('aria-pressed')).toBe('true')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('notes save per matchup and never show another opponent\'s', () => {
    const { rerender } = render(<MatchupDoc {...props()} />)
    fireEvent.change(screen.getByLabelText('Game plan'), { target: { value: 'Trick Room into them' } })
    expect(JSON.parse(localStorage.getItem('prep:l1:u1:doc-notes:t1:t2')!).plan).toBe('Trick Room into them')
    rerender(<MatchupDoc {...props({ opponent: { id: 't3', name: 'Charlie', colorIndex: 2 } })} />)
    expect((screen.getByLabelText('Game plan') as HTMLTextAreaElement).value).toBe('')
    expect(localStorage.getItem('prep:l1:u1:doc-notes:t1:t3')).toBeNull()
  })
})

describe('MatchupDoc section nav', () => {
  it('every nav chip points at a section that exists, sits under the app header and marks one chip current', () => {
    render(<MatchupDoc {...props()} />)
    const nav = screen.getByRole('navigation', { name: 'Matchup doc sections' })
    expect(nav.style.top).toBe('56px')
    expect(nav.className).toContain('bg-background')
    const links = within(nav).getAllByRole('link')
    for (const a of links) {
      const target = document.getElementById(a.getAttribute('href')!.slice(1))
      expect(target).toBeTruthy()
      // html's scroll-padding clears the page's own bars; the section adds this nav (44).
      expect(target!.style.scrollMarginTop).toBe('44px')
    }
    expect(links.filter(a => a.getAttribute('aria-current')).map(a => a.textContent)).toEqual(['Rosters'])
    fireEvent.click(links[4])
    expect(links.filter(a => a.getAttribute('aria-current')).map(a => a.textContent)).toEqual(['Their moves'])
  })

  it('stacks under the league\'s sticky LeagueNav when the page has one', () => {
    const leagueNav = document.createElement('div')
    leagueNav.setAttribute('data-league-nav', '')
    Object.defineProperty(leagueNav, 'offsetHeight', { value: 45 })
    document.body.appendChild(leagueNav)
    // As in a browser: observe() reports the first size.
    vi.stubGlobal('ResizeObserver', class { constructor(private report: () => void) {} observe() { this.report() } disconnect() {} })
    try {
      render(<MatchupDoc {...props()} />)
      expect(screen.getByRole('navigation', { name: 'Matchup doc sections' }).style.top).toBe('101px')
    } finally {
      vi.unstubAllGlobals()
      leagueNav.remove()
    }
  })
})

describe('MatchupDoc on a phone', () => {
  beforeEach(() => { media.desktop = false })

  it('rosters, your type chart, move cards, threat lists and per-Pokemon notes start collapsed', () => {
    render(<MatchupDoc {...props()} />)
    // Rosters: collapsed, no cards until opened.
    expect(document.querySelectorAll('[data-mon-card]').length).toBe(0)
    const roster = document.querySelector('[data-roster="t1"]') as HTMLElement
    fireEvent.click(within(roster).getByRole('button', { expanded: false }))
    expect(document.querySelectorAll('[data-mon-card]').length).toBe(2)

    // Types: their chart open, yours collapsed with its holes as the summary.
    expect(document.querySelector('[data-team-chart="them"] table')).toBeTruthy()
    expect(document.querySelector('[data-team-chart="you"] table')).toBeNull()

    // Their moves: closed cards with a one-line summary of the non-empty groups and hit counts.
    const weavileCard = document.querySelectorAll('[data-their-card]')[0] as HTMLElement
    expect(weavileCard.querySelector('[data-move-group]')).toBeNull()
    expect(weavileCard.querySelector('[data-move-summary]')!.textContent)
      .toBe('Priority, Setup, Speed control, Fake Out / Protect · You hit it with 2 / It hits 1')
    fireEvent.click(within(weavileCard).getByRole('button', { expanded: false }))
    expect(weavileCard.querySelector('[data-move-group="Setup"]')).toBeTruthy()

    // Threats: both sides closed; worries stay visible.
    expect(document.querySelectorAll('[data-threat-side] [data-hit-chip]').length).toBe(0)
    expect(document.querySelector('[data-worries]')).toBeTruthy()

    // Notes: plan and leads visible, the per-Pokemon list closed.
    expect(screen.getByLabelText('Game plan')).toBeTruthy()
    expect(screen.queryByLabelText('Note on Weavile')).toBeNull()
    expect(screen.getByText('0 of 2 noted')).toBeTruthy()
  })
})

describe('useMatchupNotes', () => {
  it('reads corrupt JSON as empty notes', () => {
    localStorage.setItem('prep:x:doc-notes:a:b', '{broken')
    const { result } = renderHook(() => useMatchupNotes('prep:x', 'a', 'b'))
    expect(result.current.notes).toEqual({ plan: '', leads: '', mons: {} })
    act(() => result.current.setMonNote('p1', 'Scarf?'))
    expect(JSON.parse(localStorage.getItem('prep:x:doc-notes:a:b')!).mons).toEqual({ p1: 'Scarf?' })
  })

  it('in memory (no store key) keeps each matchup apart', () => {
    const setItem = vi.spyOn(window.localStorage, 'setItem')
    const { result, rerender } = renderHook(({ opp }) => useMatchupNotes(null, 'a', opp), { initialProps: { opp: 'b' } })
    act(() => result.current.update({ leads: 'Lead X' }))
    expect(result.current.notes.leads).toBe('Lead X')
    rerender({ opp: 'c' })
    expect(result.current.notes.leads).toBe('')
    rerender({ opp: 'b' })
    expect(result.current.notes.leads).toBe('Lead X')
    expect(setItem).not.toHaveBeenCalled()
    setItem.mockRestore()
  })
})

describe('HitChips', () => {
  it('shows 5 chips, then "+N more" expands the rest', () => {
    const hits = Array.from({ length: 7 }, (_, i) => {
      const m = mon(`mon${i}`, ['ice'], 50)
      const best = { type: 'ice', stab: true, label: 'STAB Ice' }
      return { mon: m, via: [best], best, stab: true }
    })
    render(<HitChips hits={hits} empty="none" />)
    expect(document.querySelectorAll('[data-hit-chip]').length).toBe(5)
    fireEvent.click(screen.getByRole('button', { name: '+2 more' }))
    expect(document.querySelectorAll('[data-hit-chip]').length).toBe(7)
  })
})

describe('MatchupDoc batch 4 sections', () => {
  it('shows My team (Showdown) under the overview and a Utility matrix with Intimidate on your side', () => {
    render(<MatchupDoc {...props()} />)
    const card = document.querySelector('[data-my-team-card]')!
    expect(within(card as HTMLElement).getByRole('heading', { name: 'My team (Showdown)' })).toBeTruthy()
    expect(card.compareDocumentPosition(document.querySelector('nav[aria-label="Matchup doc sections"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const matrix = document.querySelector('[data-utility-matrix="doubles"]')!
    const intimidate = matrix.querySelector('[data-utility-row="intimidate"]')!
    const [you, them] = [...intimidate.querySelectorAll('td')].map(td => td.textContent)
    expect(you).toContain('Arcanine')
    expect(them).toBe('–')
    expect(within(matrix as HTMLElement).getByRole('columnheader', { name: 'You · Alpha' })).toBeTruthy()
  })

  it('adds Scouting for a league only', () => {
    const { unmount } = render(<MatchupDoc {...props()} />)
    expect(document.querySelector('[data-scouting]')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Scouting' })).toBeNull()
    unmount()
    render(<MatchupDoc {...props({ leagueId: 'l1' })} />)
    expect(document.querySelector('[data-scouting]')!.textContent).toBe('l1/t2/Bravo')
    expect(screen.getByRole('link', { name: 'Scouting' })).toHaveAttribute('href', '#doc-scouting')
  })
})
