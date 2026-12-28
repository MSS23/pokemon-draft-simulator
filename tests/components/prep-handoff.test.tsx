/**
 * Leaving prep: "Copy both teams for Showdown calc" (their side never carries their prep),
 * your private speed reads, the Switch Rental Team code, and the printable team sheet.
 */
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { CalcHandoff } from '@/components/prep/CalcHandoff'
import { SwitchTeamPanel } from '@/components/prep/build/SwitchTeamPanel'
import { SpeedPanel } from '@/components/league/prep/PrepSpeedTab'
import { PrepRulesProvider } from '@/components/prep/PrepRulesContext'
import { getPrepRules } from '@/lib/prep/format-rules'
import { emptyBuild, type BuildState } from '@/lib/prep/team-builder'
import { EMPTY_TRAINER } from '@/lib/prep/trainer-info'
import type { PrepMon } from '@/lib/prep/types'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true, useIsMobile: () => false }))

const VGC = getPrepRules('vgc-reg-h')
const stats = { hp: 80, atk: 60, def: 70, spa: 60, spd: 70, spe: 100 }
const mine: PrepMon[] = [{
  pickId: 'm1', pokemonId: '727', name: 'incineroar', types: ['fire', 'dark'], abilities: ['Intimidate'], stats,
  set: { name: 'Incineroar', item: 'Sitrus Berry', ability: 'Intimidate', evs: {}, ivs: {}, moves: ['Fake Out'] },
}]
const theirs: PrepMon[] = [{
  pickId: 't1', pokemonId: '445', name: 'garchomp', types: ['dragon', 'ground'], abilities: ['Rough Skin'], stats,
  set: { name: 'Garchomp', item: 'Their Secret Item', evs: {}, ivs: {}, moves: ['Their Secret Move'] },
}]
const wrap = (ui: React.ReactNode) => <PrepRulesProvider value={VGC}>{ui}</PrepRulesProvider>

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Calc handoff', () => {
  it('copies both teams; their side has your read, never their set', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const store = 'prep:l1:user_a'
    // Speed tiers tab: set a read on Garchomp (Choice Scarf), then move to the Damage calc tab.
    const speedTab = render(wrap(<SpeedPanel mine={mine} theirs={theirs} storeKey={store} teamId="a" opponentId="b" />))
    fireEvent.click(screen.getByRole('button', { name: /^Their spreads and items/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Set read for Garchomp' }))
    fireEvent.change(screen.getByLabelText('Item'), { target: { value: 'Choice Scarf' } })
    expect(screen.getByText('Your read, Scarf')).toBeInTheDocument()
    speedTab.unmount()
    render(wrap(<CalcHandoff mine={mine} theirs={theirs} storeKey={store} teamId="a" opponentId="b" />))

    fireEvent.click(screen.getByRole('button', { name: 'Copy both teams for Showdown calc' }))
    await waitFor(() => expect(screen.getByText('Copied both teams.')).toBeInTheDocument())
    const text = writeText.mock.calls[0][0] as string
    expect(text).toContain('Incineroar @ Sitrus Berry')
    expect(text).toContain('Garchomp @ Choice Scarf')
    expect(text).not.toContain('Secret')

    const links = screen.getAllByRole('link')
    expect(links.map(a => a.getAttribute('href'))).toEqual(['https://calc.pokemonshowdown.com/', 'https://vgcmulticalc.com/'])
    expect(links.every(a => a.getAttribute('rel') === 'noopener noreferrer')).toBe(true)
  })

  it('the read is saved privately for this matchup only', () => {
    const store = 'prep:l1:user_a'
    const first = render(wrap(<SpeedPanel mine={mine} theirs={theirs} storeKey={store} teamId="a" opponentId="b" />))
    fireEvent.click(screen.getByRole('button', { name: /^Their spreads and items/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Set read for Garchomp' }))
    first.unmount()
    render(wrap(<SpeedPanel mine={mine} theirs={theirs} storeKey={store} teamId="a" opponentId="b" />))
    expect(screen.getByText('Your read')).toBeInTheDocument()
    expect(localStorage.getItem(`${store}:speed-overrides:a:b`)).toContain('"t1"')
  })

  it('offers Stat Points only in Champions', () => {
    const { unmount } = render(wrap(<CalcHandoff mine={mine} theirs={theirs} storeKey={null} />))
    expect(screen.queryByRole('group', { name: 'Calc units' })).toBeNull()
    unmount()
    render(<PrepRulesProvider value={getPrepRules('vgc-reg-md')}><CalcHandoff mine={mine} theirs={theirs} storeKey={null} /></PrepRulesProvider>)
    expect(within(screen.getByRole('group', { name: 'Calc units' })).getByRole('button', { name: 'Showdown EVs' })).toHaveAttribute('aria-pressed', 'true')
  })
})

function Panel({ initial }: { initial: BuildState }) {
  const [build, setBuild] = useState(initial)
  const [info, setInfo] = useState(EMPTY_TRAINER)
  return wrap(<>
    <SwitchTeamPanel build={build} setBuild={fn => setBuild(fn)} roster={mine} data={null} teamName="Alpha" trainer={{ info, setInfo }} />
    <output data-testid="rental">{build.rental ?? ''}</output>
  </>)
}

describe('Switch team panel', () => {
  it('saves a Rental Team code leniently and refuses a bad one', () => {
    render(<Panel initial={emptyBuild(VGC)} />)
    const input = screen.getByLabelText('Rental Team code')
    fireEvent.change(input, { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save code' }))
    expect(screen.getByText(/6 to 20 of them/)).toBeInTheDocument()
    expect(screen.getByTestId('rental').textContent).toBe('')

    fireEvent.change(input, { target: { value: 'abcd-1234 efgh' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save code' }))
    expect(screen.getByTestId('rental').textContent).toBe('ABCD1234EFGH')
    expect(input).toHaveValue('ABCD 1234 EFGH')
    expect(screen.getByText('Saved. Only you can see it.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByTestId('rental').textContent).toBe('')
  })

  it('prints only the team sheet of the chosen team', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    render(<Panel initial={{ ...emptyBuild(VGC), chosen: ['m1'], rental: 'ABCD1234EFGH', sets: { m1: { item: 'Sitrus Berry', ability: 'Intimidate', invest: {}, tera: 'Grass', moves: ['fakeout'] } } }} />)
    fireEvent.click(screen.getByRole('button', { name: /^Printable team sheet/ }))
    const sheet = document.querySelector('[data-team-sheet]')!
    expect(within(sheet as HTMLElement).getByText('Incineroar')).toBeInTheDocument()
    expect(sheet.textContent).toContain('Tera Type')
    expect(sheet.textContent).toContain('ABCD 1234 EFGH')
    fireEvent.click(screen.getByRole('button', { name: 'Print team sheet' }))
    expect(print).toHaveBeenCalledOnce()
    expect(document.body.querySelector(':scope > [data-print-sheet] [data-sheet-row="Incineroar"]')).not.toBeNull()
  })

  it('fills the printed header from trainer info, and keeps the blank line for an empty or cleared field', () => {
    vi.spyOn(window, 'print').mockImplementation(() => {})
    render(<Panel initial={{ ...emptyBuild(VGC), chosen: ['m1'], sets: { m1: { item: '', ability: '', invest: {}, moves: [] } } }} />)
    fireEvent.click(screen.getByRole('button', { name: /^Printable team sheet/ }))
    const field = (key: string) => document.querySelector(`[data-team-sheet] [data-sheet-field="${key}"]`)!.textContent
    expect(['player', 'profile', 'playerId', 'battleTeam'].map(field)).toEqual(Array(4).fill('\u00a0'))
    fireEvent.change(screen.getByLabelText('Player name'), { target: { value: '<img src=x>' } })
    fireEvent.change(screen.getByLabelText('Player ID'), { target: { value: '1234567' } })
    fireEvent.click(screen.getByRole('button', { name: 'Print team sheet' }))
    const printed = document.body.querySelector(':scope > [data-print-sheet]')!
    expect(printed.textContent).toContain('<img src=x>')
    expect(printed.querySelector('img')).toBeNull()
    expect(printed.textContent).toContain('1234567')
    expect(field('profile')).toBe('\u00a0')
    fireEvent.click(screen.getByRole('button', { name: 'Clear trainer info' }))
    expect(field('player')).toBe('\u00a0')
  })
})
