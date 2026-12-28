import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const getTeamScoutingData = vi.fn()
vi.mock('@/lib/league-service', () => ({ LeagueService: { getTeamScoutingData: (...a: unknown[]) => getTeamScoutingData(...a) } }))
vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true, useIsMobile: () => false }))

import { CalcHandoff } from '@/components/prep/CalcHandoff'
import { PrepSpeedTab } from '@/components/league/prep/PrepSpeedTab'
import { OpponentScouting } from '@/components/prep/doc/OpponentScouting'
import { UtilityMatrix } from '@/components/prep/doc/UtilityMatrix'
import { PrepRulesProvider } from '@/components/prep/PrepRulesContext'
import { useScoutingBook } from '@/components/prep/useScoutingBook'
import { getPrepRules } from '@/lib/prep/format-rules'
import { seenUtility } from '@/lib/prep/scouting-book'
import type { PrepData, PrepMon } from '@/lib/prep/types'

const STORE = 'prep:L1:user_a'
const stats = { hp: 80, atk: 60, def: 70, spa: 60, spd: 70, spe: 100 }
const theirs: PrepMon[] = [
  { pickId: 'chomp', pokemonId: '445', name: 'garchomp', types: ['dragon', 'ground'], abilities: ['Rough Skin', 'Sand Veil'], stats },
  { pickId: 'talon', pokemonId: '663', name: 'talonflame', types: ['fire', 'flying'], abilities: ['Gale Wings'], stats },
]
const tailwind = { name: 'Tailwind', type: 'Flying', category: 'Status' as const, basePower: 0, accuracy: null, priority: 0, spread: false, contact: false, shortDesc: '' }
const data = {
  version: 1, moves: { tailwind }, unresolved: [], unknownMoves: [],
  learnsets: { garchomp: { from: 'gen9', sdId: 'garchomp', moves: [] }, talonflame: { from: 'gen9', sdId: 'talonflame', moves: ['tailwind'] } },
} as unknown as PrepData
const names: Record<string, string> = { kanto: 'Kanto Kings' }

function Doc({ roster = theirs }: { roster?: PrepMon[] }) {
  const scouting = useScoutingBook(STORE, 'me', 'opp')
  return (
    <>
      <OpponentScouting storeKey={STORE} leagueId="L1" opponentTeamId="opp" opponentName="Johto Jets" theirs={roster} scouting={scouting} data={null} teamName={id => names[id] ?? ''} />
      <UtilityMatrix mine={[]} theirs={theirs} data={data} myName="Me" theirName="Johto Jets" seen={seenUtility(scouting.book.applied)} />
    </>
  )
}
const VGC = getPrepRules('vgc-reg-h')
const wrap = (ui: React.ReactNode) => <PrepRulesProvider value={VGC}>{ui}</PrepRulesProvider>
const row = (name: string) => within(document.querySelector<HTMLElement>(`[data-scout-mon="${name}"]`)!)
const week = (n: number) => within(document.querySelector<HTMLElement>(`[data-scout-week="${n}"]`)!)

const report = (games: unknown[]) => JSON.stringify({ submissions: { home: { report: { games } } } })
const matches = [
  { id: 'm1', week_number: 1, status: 'completed', home_team_id: 'opp', away_team_id: 'kanto', home_score: 0, away_score: 1, winner_team_id: 'kanto',
    notes: report([{ gameNumber: 1, winner: 'away', brought: { home: ['chomp'], away: [] }, events: [] }]) },
  { id: 'm2', week_number: 2, status: 'completed', home_team_id: 'opp', away_team_id: 'kanto', home_score: 1, away_score: 0, winner_team_id: 'opp',
    notes: report([{
      gameNumber: 1, winner: 'home', brought: { home: ['chomp'], away: [] }, leads: { home: ['chomp'], away: [] }, events: [],
      tera: [{ team: 'home', mon: 'chomp', type: 'Steel' }], replayUrl: 'https://replay.pokemonshowdown.com/gen9ou-1',
      revealed: { home: { chomp: { moves: ['Earthquake', 'Tailwind'], item: 'Choice Scarf', ability: 'Rough Skin', tera: 'Steel' } }, away: {} },
    }]) },
]
const loaded = (over = {}) => ({ matches, legacy: new Map(), picks: new Map(), ...over })

afterEach(() => { cleanup(); localStorage.clear(); getTeamScoutingData.mockReset() })

describe('OpponentScouting', () => {
  it('shows an empty state before any completed report, with the roster ready for notes', async () => {
    getTeamScoutingData.mockResolvedValue(loaded({ matches: [] }))
    render(wrap(<Doc />))
    expect(await screen.findByText('No completed match reports for Johto Jets yet.')).toBeInTheDocument()
    expect(row('garchomp').getByText('Not brought yet')).toBeInTheDocument()
    expect(row('garchomp').queryByRole('button', { name: /Use in prep/ })).toBeNull()
  })

  it('offers a retry when reports fail to load, and keeps my notes usable', async () => {
    getTeamScoutingData.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(loaded())
    render(wrap(<Doc />))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load past match reports.')
    expect(row('garchomp').getByRole('button', { name: /Add notes/ })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Week 2 vs Kanto Kings')).toBeInTheDocument()
  })

  it('lists what an older report without a bring list shows, labelled as inferred', async () => {
    getTeamScoutingData.mockResolvedValue(loaded({
      matches: [{ id: 'm1', week_number: 2, status: 'completed', home_team_id: 'opp', away_team_id: 'me', notes: null, youtube_url: 'https://www.youtube.com/watch?v=abc123DEF45' }],
      legacy: new Map([['m1', { opp: { 'pick-gone': { k: 2, d: 1 } } }]]),
      picks: new Map([['pick-gone', { name: 'Dragonite', pokemonId: '149' }]]),
    }))
    render(wrap(<Doc />))
    expect((await screen.findAllByText('Dragonite')).length).toBeGreaterThan(0)
    expect(screen.getByText('Also seen, not on the current roster')).toBeInTheDocument()
    expect(week(2).getByText('Seen scoring or fainting')).toBeInTheDocument()
    expect(week(2).getByText('Moves/items not recorded for this report.')).toBeInTheDocument()
    expect(week(2).getByRole('link', { name: 'Open Week 2 match' })).toHaveAttribute('href', '/league/L1/matchup/m1')
    expect(screen.getByText(/prep, Build sets and team sheets are never shown/)).toBeInTheDocument()
  })

  it('shows every drafted Pokemon with its usage and revealed set, and the history by week', async () => {
    getTeamScoutingData.mockResolvedValue(loaded())
    render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    expect(row('garchomp').getByText('Brought 2/2 weeks (100%)')).toBeInTheDocument()
    expect(row('garchomp').getByText('Choice Scarf')).toBeInTheDocument()
    expect(row('garchomp').getByText('Tailwind')).toBeInTheDocument()
    expect(row('talonflame').getByText('Not brought yet (0/2 weeks)')).toBeInTheDocument()

    expect(week(2).getByText('Won 1-0')).toBeInTheDocument()
    expect(week(2).getByText('Lead')).toBeInTheDocument()
    expect(week(2).getByText(/Choice Scarf · Rough Skin · Earthquake, Tailwind/)).toBeInTheDocument()
    expect(week(2).getByRole('link', { name: /^Replay/ })).toHaveAttribute('href', 'https://replay.pokemonshowdown.com/gen9ou-1')
    fireEvent.click(week(1).getByRole('button', { name: /Week 1 vs Kanto Kings/ }))
    expect(week(1).getByText('Moves/items not recorded for this report.')).toBeInTheDocument()
  })

  it('keeps my Switch notes beside the replay facts and saves them for this matchup', async () => {
    getTeamScoutingData.mockResolvedValue(loaded())
    const first = render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    fireEvent.click(row('garchomp').getByRole('button', { name: /Add notes/ }))
    await waitFor(() => expect(row('garchomp').getByLabelText('Item')).toBeEnabled())
    fireEvent.change(row('garchomp').getByLabelText('Item'), { target: { value: 'Focus Sash' } })
    fireEvent.change(row('garchomp').getByLabelText('Note for that week'), { target: { value: 'Led and used Tailwind' } })
    expect(row('garchomp').getByText('Choice Scarf')).toBeInTheDocument()
    expect(row('garchomp').getByText('Focus Sash')).toBeInTheDocument()
    expect(row('garchomp').getByText('Your note differs')).toBeInTheDocument()
    for (const el of document.querySelectorAll('[data-scout-editor] :is(input, select, textarea)')) {
      expect(el.id).not.toBe('')
      expect(el.getAttribute('name')).toBeTruthy()
    }
    first.unmount()
    render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    expect(row('garchomp').getByText('Focus Sash')).toBeInTheDocument()
    expect(week(2).getByText('Led and used Tailwind')).toBeInTheDocument()
  })

  it('"Use in prep" reaches Utility, Speed and the calc text, never a read I set, and can be undone', async () => {
    getTeamScoutingData.mockResolvedValue(loaded())
    const doc = render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    const tailwindRow = () => document.querySelector('[data-utility-row="tailwind"]')
    expect(tailwindRow()).not.toHaveTextContent('Garchomp')
    await waitFor(() => expect(row('garchomp').getByRole('button', { name: /Use in prep/ })).toBeEnabled())
    fireEvent.click(row('garchomp').getByRole('button', { name: /Use in prep/ }))
    expect(tailwindRow()).toHaveTextContent('GarchompSeen')
    expect(tailwindRow()).not.toHaveTextContent('TalonflameSeen')
    expect(row('garchomp').getByText('In prep')).toBeInTheDocument()
    doc.unmount()

    const speed = render(wrap(<PrepSpeedTab mine={[]} theirs={theirs} storageKey={STORE} teamId="me" opponentId="opp" />))
    expect(document.querySelector('[data-speed-hints]')).toHaveTextContent('Seen: Choice Scarf')
    expect(screen.getByText('Max+, Scarf (seen)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Their spreads and items/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Set read for Garchomp' }))
    expect(screen.getByText('Your read, Scarf (seen)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Put Choice Scarf in my read/ }))
    expect(screen.getByText('Your read, Scarf')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear read for Garchomp' }))
    speed.unmount()

    const calcText = () => {
      const calc = render(wrap(<CalcHandoff mine={[]} theirs={theirs} storeKey={STORE} teamId="me" opponentId="opp" />))
      fireEvent.click(screen.getByRole('button', { name: /^Preview/ }))
      const { value } = screen.getByLabelText<HTMLTextAreaElement>('Both teams for a damage calc')
      calc.unmount()
      return value
    }
    expect(calcText()).toContain('Scouted (Garchomp) @ Choice Scarf')
    expect(calcText()).toContain('- Earthquake')

    render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    await waitFor(() => expect(row('garchomp').getByRole('button', { name: /Undo/ })).toBeEnabled())
    fireEvent.click(row('garchomp').getByRole('button', { name: /Undo/ }))
    cleanup()
    expect(calcText()).not.toContain('Scouted')
  })

  it('Undo after "Use my notes" goes back to the set before it, and never touches my speed read', async () => {
    const reads = `${STORE}:speed-overrides:me:opp`
    localStorage.setItem(reads, JSON.stringify({ book: { value: { chomp: { invest: 252, nature: 'plus', item: '' } } }, version: 1, dirty: false }))
    const before = localStorage.getItem(reads)
    localStorage.setItem(`${STORE}:scouting:me:opp`, JSON.stringify({ v: 1, notes: { chomp: { item: 'Focus Sash' } } }))
    getTeamScoutingData.mockResolvedValue(loaded())
    render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    const click = (name: RegExp) => fireEvent.click(row('garchomp').getByRole('button', { name }))
    const inPrep = () => document.querySelector('[data-scout-applied]')
    await waitFor(() => expect(row('garchomp').getByRole('button', { name: /Use in prep/ })).toBeEnabled())
    click(/Use in prep/)
    expect(inPrep()).toHaveTextContent('Choice Scarf')
    click(/Use my notes/)
    expect(inPrep()).toHaveTextContent('Focus Sash')
    click(/Undo/)
    expect(inPrep()).toHaveTextContent('Choice Scarf')
    click(/Undo/)
    expect(inPrep()).toBeNull()
    expect(localStorage.getItem(reads)).toBe(before)
  })

  it('offers "Use my notes" when my note matches an older replay but not the latest one', async () => {
    const shown = (item: string) => report([{ gameNumber: 1, winner: 'home', brought: { home: ['chomp'], away: [] }, events: [],
      revealed: { home: { chomp: { moves: ['Earthquake'], item } }, away: {} } }])
    localStorage.setItem(`${STORE}:scouting:me:opp`, JSON.stringify({ v: 1, notes: { chomp: { item: 'Focus Sash' } } }))
    getTeamScoutingData.mockResolvedValue(loaded({ matches: [{ ...matches[0], notes: shown('Focus Sash') }, { ...matches[1], notes: shown('Choice Scarf') }] }))
    render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    const inPrep = () => document.querySelector('[data-scout-applied]')
    await waitFor(() => expect(row('garchomp').getByRole('button', { name: /Use in prep/ })).toBeEnabled())
    fireEvent.click(row('garchomp').getByRole('button', { name: /Use in prep/ }))
    expect(inPrep()).toHaveTextContent('Choice Scarf')
    fireEvent.click(row('garchomp').getByRole('button', { name: /Use my notes/ }))
    expect(inPrep()).toHaveTextContent('Focus Sash')
    expect(row('garchomp').queryByRole('button', { name: /Use my notes/ })).toBeNull()
  })

  it('has no "Use my notes" when my note matches the latest replay', async () => {
    localStorage.setItem(`${STORE}:scouting:me:opp`, JSON.stringify({ v: 1, notes: { chomp: { item: 'Choice Scarf', moves: ['Tailwind'] } } }))
    getTeamScoutingData.mockResolvedValue(loaded())
    render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    await waitFor(() => expect(row('garchomp').getByRole('button', { name: /Use in prep/ })).toBeEnabled())
    expect(row('garchomp').queryByRole('button', { name: /Use my notes/ })).toBeNull()
  })

  it('offers "Use my notes" when only my moves differ, and keeps a noted week selectable', async () => {
    const [m1, m2] = matches
    const four = report([{ gameNumber: 1, winner: 'home', brought: { home: ['chomp'], away: [] }, events: [],
      revealed: { home: { chomp: { moves: ['Earthquake', 'Tailwind', 'Protect', 'Dragon Claw'] } }, away: {} } }])
    localStorage.setItem(`${STORE}:scouting:me:opp`, JSON.stringify({ v: 1, notes: { chomp: { moves: ['Swords Dance'], weeks: { 5: { brought: false, note: 'Seen on stream' } } } } }))
    getTeamScoutingData.mockResolvedValue(loaded({ matches: [m1, { ...m2, notes: four }] }))
    render(wrap(<Doc />))
    await screen.findByText('Week 2 vs Kanto Kings')
    await waitFor(() => expect(row('garchomp').getByRole('button', { name: /Use my notes/ })).toBeEnabled())
    fireEvent.click(row('garchomp').getByRole('button', { name: /Use my notes/ }))
    expect(document.querySelector('[data-scout-applied]')).toHaveTextContent('Swords Dance, Earthquake')

    fireEvent.click(row('garchomp').getByRole('button', { name: /Edit notes/ }))
    const select = row('garchomp').getByLabelText<HTMLSelectElement>('Week')
    expect([...select.options].map(o => o.text)).toEqual(['Week 5', 'Week 2 vs Kanto Kings', 'Week 1 vs Kanto Kings'])
    fireEvent.change(select, { target: { value: '5' } })
    const note = () => row('garchomp').getByLabelText<HTMLTextAreaElement>('Note for that week')
    expect(note().value).toBe('Seen on stream')
    fireEvent.change(note(), { target: { value: '' } })
    expect(select.value).toBe('5') // clearing the text does not jump to another week
  })
})
