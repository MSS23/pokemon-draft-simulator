import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readLeagueRules } from '@/lib/league-rules/schema'

/** League admin > Settings: the commissioner's power-rules panel (GET / PUT /api/draft/[id]/rules). */

vi.mock('@/lib/pokemon-api', () => ({ fetchPokemonForFormat: async () => [], loadPokemonForms: async () => [] }))
import { LeaguePowerRulesPanel } from '@/components/league/LeaguePowerRulesPanel'

const DRAFT = 'd1'
const off = readLeagueRules({})
const view = {
  status: 'completed', formatId: 'vgc-reg-md', timeLimit: 3600, quietHours: null,
  teraCaptains: off.teraCaptains, complexBans: [], formePricing: { mode: 'shared', exclusive: true, prices: {} },
}

const renderPanel = () => render(
  <QueryClientProvider client={new QueryClient()}><LeaguePowerRulesPanel draftId={DRAFT} /></QueryClientProvider>,
)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

afterEach(() => { vi.unstubAllGlobals() })

describe('LeaguePowerRulesPanel', () => {
  it('loads the rules, then saves Tera Captains and the night pause', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'PUT' ? json({ rules: { ...view, ...JSON.parse(String(init.body)) } }) : json({ rules: view }))
    vi.stubGlobal('fetch', fetchMock)
    renderPanel()
    fireEvent.click(await screen.findByLabelText('Tera Captains'))
    fireEvent.click(screen.getByLabelText('Pause the pick clock overnight'))
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '22:30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save league rules' }))
    await waitFor(() => expect(screen.getByText('League rules saved.')).toBeInTheDocument())

    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(put[0]).toBe(`/api/draft/${DRAFT}/rules`)
    const body = JSON.parse(String(put[1]!.body))
    expect(body.teraCaptains).toMatchObject({ enabled: true, captainsPerTeam: 2, maxCombinedPoints: 25 })
    expect(body.complexBans).toEqual([])
    expect(body.quietHours).toMatchObject({ start: '22:30', end: '08:00' })
    expect(screen.getByText(/Shared with the species/)).toBeInTheDocument()
  })

  it('shows the route message to someone who is not the host or commissioner', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'Only the host or commissioner can change league rules.' }, 403)))
    renderPanel()
    expect(await screen.findByText('Only the host or commissioner can change league rules.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save league rules' })).toBeNull()
  })
})
