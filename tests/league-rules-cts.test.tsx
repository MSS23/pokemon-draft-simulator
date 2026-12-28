import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { OwnTeamPaste } from '@/components/prep/OwnTeamPaste'
import { LeagueRulesProvider } from '@/components/prep/LeagueRulesContext'
import { readLeagueRules } from '@/lib/league-rules/schema'

/** Closed team sheets: league rules flag your own paste, never block its autofill or import. */

const set = { name: 'Cinderace', ability: 'Libero', item: 'Life Orb', moves: ['Pyro Ball'], evs: {}, ivs: {} }
const mine = [{ name: 'cinderace', pickId: 'p1', pokemonId: '815', abilities: [], types: [], stats: null, set }]
const rules = readLeagueRules({
  complexBans: [{ id: 'b1', scope: { kind: 'pokemon', names: ['Cinderace'] }, target: 'ability', values: ['Libero'] }],
})

describe('OwnTeamPaste under league rules', () => {
  it('still autofills your own team and flags the banned ability', () => {
    render(
      <LeagueRulesProvider value={{ rules, captainNames: [] }}>
        <OwnTeamPaste mine={mine} onImport={vi.fn()} />
      </LeagueRulesProvider>,
    )
    expect((screen.getByLabelText('My Showdown team') as HTMLTextAreaElement).value).toContain('Ability: Libero')
    expect(screen.getByText('Cinderace may not have the ability Libero.')).toBeInTheDocument()
  })

  it('imports a flagged team anyway', () => {
    const onImport = vi.fn()
    render(
      <LeagueRulesProvider value={{ rules, captainNames: [] }}>
        <OwnTeamPaste mine={mine} onImport={onImport} />
      </LeagueRulesProvider>,
    )
    fireEvent.paste(screen.getByLabelText('My Showdown team'), {
      clipboardData: { getData: () => 'Cinderace @ Life Orb\nAbility: Libero\n- Pyro Ball' },
    })
    expect(onImport).toHaveBeenCalledWith({ p1: expect.objectContaining({ item: 'Life Orb', moves: ['Pyro Ball'] }) })
  })

  it('shows no flags when the league has no rules', () => {
    const { container } = render(<OwnTeamPaste mine={mine} onImport={vi.fn()} />)
    expect((screen.getByLabelText('My Showdown team') as HTMLTextAreaElement).value).toContain('Cinderace @ Life Orb')
    expect(container.querySelector('[data-league-flags]')).toBeNull()
  })
})
