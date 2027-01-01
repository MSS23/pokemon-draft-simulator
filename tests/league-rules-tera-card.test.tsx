import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readLeagueRules, type LeagueRules } from '@/lib/league-rules/schema'

/** The coach's Tera Captain picker on the league team page. */

let rules: LeagueRules = readLeagueRules({})
vi.mock('@/hooks/useLeagueRules', () => ({
  leagueRulesQueryKey: (id: string) => ['league-rules', id],
  useLeagueRules: () => ({ rules, isLoading: false }),
}))

import { TeraCaptainsCard } from '@/components/league/TeraCaptainsCard'

const DRAFT = 'd1'
const TEAM = 't1'
const picks = [
  { id: 'p1', pokemonName: 'Garchomp', cost: 15 },
  { id: 'p2', pokemonName: 'Rotom-Wash', cost: 8 },
  { id: 'p3', pokemonName: 'Terapagos', cost: 20 },
]

const renderCard = (isOwner = true) => render(
  <QueryClientProvider client={new QueryClient()}>
    <TeraCaptainsCard draftId={DRAFT} teamId={TEAM} picks={picks} isOwner={isOwner} />
  </QueryClientProvider>,
)

afterEach(() => { vi.unstubAllGlobals() })

describe('TeraCaptainsCard', () => {
  it('renders nothing when the league has no Tera Captains rule', () => {
    rules = readLeagueRules({})
    const { container } = renderCard()
    expect(container.querySelector('[data-tera-captains]')).toBeNull()
  })

  it('disables ineligible Pokémon with the reason and saves the chosen captains', async () => {
    rules = readLeagueRules({ teraCaptains: { enabled: true, captainsPerTeam: 2, maxCombinedPoints: 25, ineligiblePokemon: ['Terapagos'] } })
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    renderCard()
    expect(screen.getByText('Declare your 2 Tera Captains (25 pts or less combined). Only captains may Terastallize.')).toBeInTheDocument()
    expect(screen.getByLabelText(/Terapagos/)).toBeDisabled()
    expect(screen.getByText('Terapagos may not be a Tera Captain.')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(/Garchomp/))
    expect(screen.getByText('Choose 2 Tera Captains (1 chosen).')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Declare captains' })).toBeDisabled()

    fireEvent.click(screen.getByLabelText(/Rotom-Wash/))
    expect(screen.getByText('2 of 2 chosen · 23 / 25 pts')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Declare captains' }))
    await waitFor(() => expect(screen.getByText('Tera Captains saved.')).toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith(`/api/draft/${DRAFT}/tera-captains`, expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ teamId: TEAM, pickIds: ['p1', 'p2'] }),
    }))
  })

  it('lets the coach remove a declared captain that became ineligible', () => {
    rules = readLeagueRules({
      teraCaptains: { enabled: true, captainsPerTeam: 2, ineligiblePokemon: ['Terapagos'] },
      teraCaptainDeclarations: { [TEAM]: { pickIds: ['p1', 'p3'], declaredAt: '2026-12-01T00:00:00.000Z' } },
    })
    renderCard()
    const terapagos = screen.getByLabelText(/Terapagos/)
    expect(terapagos).toBeEnabled()
    fireEvent.click(terapagos)
    expect(terapagos).not.toBeChecked()
  })

  it('drops a declared captain that left the roster, so the coach can declare again', () => {
    rules = readLeagueRules({
      teraCaptains: { enabled: true, captainsPerTeam: 2 },
      teraCaptainDeclarations: { [TEAM]: { pickIds: ['p1', 'traded-away'], declaredAt: '2026-12-01T00:00:00.000Z' } },
    })
    renderCard()
    expect(screen.getByText('1 of 2 chosen · 15 / 25 pts')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(/Rotom-Wash/))
    expect(screen.getByRole('button', { name: 'Update captains' })).toBeEnabled()
  })

  it('shows other coaches the declared captains only', () => {
    rules = readLeagueRules({
      teraCaptains: { enabled: true },
      teraCaptainDeclarations: { [TEAM]: { pickIds: ['p2'], declaredAt: '2026-12-01T00:00:00.000Z' } },
    })
    renderCard(false)
    expect(screen.getByRole('list', { name: 'Declared Tera Captains' })).toHaveTextContent('Rotom-Wash')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  const afterDeadline = (pickIds: string[], maxCombinedPoints = 25) => readLeagueRules({
    teraCaptains: { enabled: true, captainsPerTeam: 2, maxCombinedPoints, declarationDeadline: '2020-01-01T00:00:00Z' },
    teraCaptainDeclarations: { [TEAM]: { pickIds, declaredAt: '2019-12-01T00:00:00.000Z' } },
  })

  it('opens after the deadline for a captain that left, and locks the one that stays', () => {
    rules = afterDeadline(['p1', 'traded-away'])
    renderCard()
    expect(screen.getByText('A Tera Captain left your team, so you can name 1 replacement. Your other captains stay.')).toBeInTheDocument()
    expect(screen.getByLabelText(/Garchomp/)).toBeChecked()
    expect(screen.getByLabelText(/Garchomp/)).toBeDisabled()
    fireEvent.click(screen.getByLabelText(/Rotom-Wash/))
    expect(screen.getByRole('button', { name: 'Name replacement' })).toBeEnabled()
  })

  it('says when no Pokémon on the roster fits the open slot', () => {
    rules = afterDeadline(['p1', 'traded-away'], 20)
    renderCard()
    expect(screen.getByText(/No Pokémon on your roster fits the league rules/)).toBeInTheDocument()
  })

  it('stays closed after the deadline while every captain is on the team', () => {
    rules = afterDeadline(['p1', 'p2'])
    renderCard()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
