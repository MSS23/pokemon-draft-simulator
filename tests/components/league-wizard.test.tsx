import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const auth = vi.hoisted(() => ({ user: null as null | { id: string; user_metadata: { display_name: string } }, loading: false }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@clerk/nextjs', () => ({ useUser: () => ({ isLoaded: !auth.loading, user: auth.user }), useClerk: () => ({}) }))
vi.mock('@/lib/analytics', () => ({ analytics: { draftCreated: vi.fn(), inviteCopied: vi.fn() } }))
const prices = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('@/lib/pokemon-api', () => ({ fetchPokemonForFormat: prices.load }))

import { MotionGlobalConfig } from 'framer-motion'
import AuctionNomination from '@/components/draft/AuctionNomination'
import { LeagueWizard } from '@/components/start-league/LeagueWizard'
import { bidSeconds } from '@/lib/draft-clock'
import { createDraftRequestSchema } from '@/lib/schemas'
import type { Pokemon } from '@/types'

MotionGlobalConfig.skipAnimations = true // happy-dom rejects a cancelled animation
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const WEBHOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnop'

describe('Start a league wizard', () => {
  const fetchMock = vi.fn()
  /** A new account per test: the wizard remembers saves per account and draft. */
  let me = 'u0'
  let accounts = 0
  beforeEach(() => {
    me = `u${++accounts}`
    sessionStorage.clear()
    auth.user = null
    auth.loading = false
    prices.load.mockImplementation(async () => Array.from({ length: 300 }, () => ({ cost: 10 })))
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  /** Rooms ROOM01, ROOM02… are created at once; each Discord save waits until the test answers it. */
  const holdDiscordSaves = () => {
    const saves: ((r: Response) => void)[] = []
    let rooms = 0
    fetchMock.mockImplementation((url: string) => (url === '/api/draft/create'
      ? Promise.resolve(Response.json({ roomCode: `ROOM0${++rooms}`, draftUuid: `uuid-${rooms}` }))
      : new Promise<Response>(resolve => { saves.push(resolve) })))
    return saves
  }

  it('keeps every choice through Back and a refresh', async () => {
    const { unmount } = render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('radio', { name: /^Singles/ }))
    fireEvent.click(screen.getByRole('radio', { name: /Nintendo Switch/ }))
    click('Next: Draft')
    fireEvent.click(screen.getByRole('radio', { name: /^Auction/ }))
    fireEvent.change(screen.getByLabelText('Teams'), { target: { value: '6' } })
    fireEvent.change(screen.getByLabelText('Points per team'), { target: { value: '150' } })
    click('Back')
    expect(screen.getByRole('radio', { name: /^Singles/ })).toBeChecked()
    click('Next: Draft')
    unmount()

    render(<LeagueWizard />)
    expect(await screen.findByLabelText('Points per team')).toHaveValue(150)
    expect(screen.getByLabelText('Teams')).toHaveValue('6')
    expect(screen.getByRole('radio', { name: /^Auction/ })).toBeChecked()
  })

  it('sets the roster size: the budget follows it, and Back, a refresh and signing in keep it', async () => {
    const { unmount } = render(<LeagueWizard />)
    await screen.findByRole('radio', { name: /^Singles/ })
    expect(screen.getByText('Set up now, sign in at the end.')).toBeInTheDocument()
    click('Next: Draft')
    const size = screen.getByLabelText<HTMLSelectElement>('Pokémon per team')
    expect(size).toHaveValue('8')
    expect([...size.options].map(o => o.value)).toEqual(['6', '8', '10', '12', 'custom'])
    const points = screen.getByLabelText('Points per team')
    await waitFor(() => expect(points).toHaveValue(90))
    fireEvent.change(size, { target: { value: '12' } })
    expect(points).toHaveValue(150) // 12 slots at 10 points, plus 10%, rounded up
    expect(screen.getByText('Minimum 120 · Suggested 150')).toBeInTheDocument()
    fireEvent.change(points, { target: { value: '110' } })
    expect(screen.getByRole('button', { name: 'Next: Invite' })).toBeDisabled()

    fireEvent.change(size, { target: { value: 'custom' } })
    const custom = screen.getByLabelText('Custom size')
    fireEvent.change(custom, { target: { value: '16' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Use 6 to 15 Pokémon.')
    expect(screen.getByRole('button', { name: 'Next: Invite' })).toBeDisabled()
    fireEvent.change(custom, { target: { value: '9' } })
    click('Back')
    click('Next: Draft')
    expect(screen.getByLabelText('Custom size')).toHaveValue(9)
    click('Next: Invite')
    expect(screen.getByText(/8 teams · 9 Pokémon each · .* · 1 minute per pick/)).toBeInTheDocument()
    unmount()

    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    fetchMock.mockResolvedValue(Response.json({ roomCode: 'ABC123', draftUuid: 'uuid-1' }))
    render(<LeagueWizard />)
    fireEvent.change(await screen.findByLabelText('Your team name'), { target: { value: 'Kanto' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Get invite link' })).toBeEnabled())
    click('Get invite link')
    await screen.findByText('ABC123')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).settings.pokemonPerTeam).toBe(9)
  })

  it('keeps a typed budget when the roster size, teams or format change, and the suggestion still follows them', async () => {
    render(<LeagueWizard />)
    await screen.findByRole('radio', { name: /^Singles/ })
    click('Next: Draft')
    const points = () => screen.getByLabelText('Points per team')
    await waitFor(() => expect(points()).toHaveValue(90))
    fireEvent.change(points(), { target: { value: '180' } })
    fireEvent.blur(points())
    fireEvent.change(screen.getByLabelText('Pokémon per team'), { target: { value: '12' } })
    expect(points()).toHaveValue(180)
    expect(screen.getByText('Minimum 120 · Suggested 150 · Yours 180')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Pokémon per team'), { target: { value: 'custom' } })
    fireEvent.change(screen.getByLabelText('Custom size'), { target: { value: '9' } })
    fireEvent.change(screen.getByLabelText('Teams'), { target: { value: '6' } })
    expect(points()).toHaveValue(180)
    click('Back')
    fireEvent.click(screen.getByRole('radio', { name: /^Singles/ }))
    click('Next: Draft')
    expect(points()).toHaveValue(180)
  })

  it('says sign-in comes at the end while the session is still loading, and not to an account', async () => {
    auth.loading = true
    const view = render(<LeagueWizard />)
    expect(await screen.findByText('Set up now, sign in at the end.')).toBeInTheDocument()
    auth.loading = false
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    view.rerender(<LeagueWizard />)
    await waitFor(() => expect(screen.queryByText(/sign in at the end/)).toBeNull())
  })

  it('suggests a budget that fills every roster and refuses one that cannot', async () => {
    render(<LeagueWizard />)
    await screen.findByRole('radio', { name: /^Singles/ })
    click('Next: Draft')
    await waitFor(() => expect(screen.getByLabelText('Points per team')).toHaveValue(90))
    fireEvent.change(screen.getByLabelText('Points per team'), { target: { value: '20' } })
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next: Invite' })).toBeDisabled()
  })

  it('refuses a snake budget that can leave the last coach short, beside the suggestion, and lets an auction have it', async () => {
    // 60 cheap Pokémon: ten of them fit in 180, but the last two of eight coaches find only the 30s.
    prices.load.mockImplementation(async () => Array.from({ length: 300 }, (_, i) => ({ cost: i < 60 ? 10 : 30 })))
    render(<LeagueWizard />)
    await screen.findByRole('radio', { name: /^Singles/ })
    click('Next: Draft')
    fireEvent.change(screen.getByLabelText('Pokémon per team'), { target: { value: '10' } })
    const points = screen.getByLabelText('Points per team')
    await waitFor(() => expect(points).toHaveValue(350))
    fireEvent.change(points, { target: { value: '180' } })
    expect(screen.getByRole('alert')).toHaveTextContent(/^Minimum 300 · Suggested 350 · Yours 180$/)
    expect(points).toBeInvalid()
    expect(points).toHaveAccessibleDescription('Minimum 300 · Suggested 350 · Yours 180') // once, not again as a hint
    expect(screen.getByRole('button', { name: 'Next: Invite' })).toBeDisabled()
    fireEvent.change(points, { target: { value: '300' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Next: Invite' })).toBeEnabled()
    fireEvent.change(points, { target: { value: '180' } })
    fireEvent.click(screen.getByRole('radio', { name: /^Auction/ }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('lets the budget be cleared and retyped, and falls back to the suggestion on blur', async () => {
    render(<LeagueWizard />)
    await screen.findByRole('radio', { name: /^Singles/ })
    click('Next: Draft')
    const field = screen.getByLabelText('Points per team')
    await waitFor(() => expect(field).toHaveValue(90))
    fireEvent.change(field, { target: { value: '' } })
    expect(field).toHaveValue(null)
    fireEvent.change(field, { target: { value: '200' } })
    expect(field).toHaveValue(200)
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.blur(field)
    expect(field).toHaveValue(90)
    fireEvent.change(field, { target: { value: '' } })
    click('Next: Invite')
    expect(screen.getByText(/ 90 points /)).toBeInTheDocument()
  })

  it('offers only bid times the room can nominate with, and the chosen one is what a lot starts with', async () => {
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    fetchMock.mockResolvedValue(Response.json({ roomCode: 'ABC123', draftUuid: 'uuid-1' }))
    render(<LeagueWizard />)
    await screen.findByRole('radio', { name: /^Singles/ })
    click('Next: Draft')
    fireEvent.change(screen.getByLabelText('Pick timer'), { target: { value: '86400' } })
    fireEvent.click(screen.getByRole('radio', { name: /^Auction/ }))
    const timer = screen.getByLabelText<HTMLSelectElement>('Bid timer')
    expect(timer).toHaveValue('60')
    expect([...timer.options].map(o => Number(o.value))).toEqual([30, 45, 60, 90, 120])
    fireEvent.change(timer, { target: { value: '90' } })
    click('Next: Invite')
    fireEvent.change(screen.getByLabelText('Your team name'), { target: { value: 'Kanto' } })
    click('Get invite link')
    await screen.findByText('ABC123')
    const { settings } = createDraftRequestSchema.parse(JSON.parse(fetchMock.mock.calls[0][1].body))
    cleanup()

    const onNominate = vi.fn(async () => {})
    const team = { id: 't1', name: 'Kanto', budgetRemaining: 100, draftOrder: 1 }
    const mon = { id: '445', name: 'Garchomp', cost: 10, types: [], stats: { total: 600 } } as unknown as Pokemon
    render(<AuctionNomination selectedPokemon={mon} userTeam={team} currentNominatingTeam={team} canNominate onNominate={onNominate} defaultAuctionDuration={bidSeconds(settings.timeLimit)} />)
    expect(screen.getByRole('combobox', { name: 'Bidding time' })).toHaveTextContent('90 seconds')
    click(/Start Auction/)
    await waitFor(() => expect(onNominate).toHaveBeenCalledWith(mon, 10, 90))
  })

  it('asks for an account only at the last step, and comes back to it', async () => {
    render(<LeagueWizard />)
    await screen.findByRole('radio', { name: /^Singles/ })
    click('Next: Draft')
    click('Next: Invite')
    expect(screen.getByRole('link', { name: 'Sign in to get the link' })).toHaveAttribute('href', '/sign-in?redirect_url=%2Fstart-league')
  })

  it('creates the room, connects Discord, shows the invite and forgets the webhook', async () => {
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    fetchMock.mockImplementation(async (url: string) => (url === '/api/draft/create'
      ? Response.json({ roomCode: 'ABC123', draftId: 'abc123', draftUuid: 'uuid-1' })
      : Response.json({ ok: true })))
    render(<LeagueWizard />)
    await screen.findByRole('radio', { name: /^Singles/ })
    click('Next: Draft')
    click('Next: Invite')
    expect(screen.getByLabelText('Your name')).toHaveValue('Ash')
    fireEvent.change(screen.getByLabelText('Your team name'), { target: { value: 'Kanto' } })
    fireEvent.change(screen.getByLabelText(/Discord webhook/), { target: { value: WEBHOOK } })
    click('Get invite link')
    expect(await screen.findByText('ABC123')).toBeInTheDocument()
    expect(await screen.findByText(/Discord is connected/)).toBeInTheDocument()
    const put = fetchMock.mock.calls.find(([url]) => url === '/api/draft/uuid-1/discord')!
    expect(JSON.parse(put[1].body)).toEqual({ draftWebhook: WEBHOOK })
    expect(sessionStorage.getItem('start-league:v1')).not.toContain('webhooks/')
    expect(screen.getByRole('link', { name: 'Open the draft room' }).getAttribute('href')).toMatch(/^\/draft\/abc123\?/)
  })

  it('keeps the room and offers a retry when Discord fails', async () => {
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    fetchMock.mockImplementation(async (url: string) => (url === '/api/draft/create'
      ? Response.json({ roomCode: 'ABC123', draftUuid: 'uuid-1' })
      : new Response('{}', { status: 503 })))
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto', webhook: WEBHOOK }))
    render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    expect(await screen.findByText(/Discord was not connected/)).toBeInTheDocument()
    expect(screen.getByText('ABC123')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect Discord' })).toBeEnabled()
  })

  it.each([
    ['success', () => Response.json({ ok: true })],
    ['failure', () => new Response('{}', { status: 503 })],
  ])('ignores a late Discord %s from the previous league', async (_, reply) => {
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    const saves = holdDiscordSaves()
    const late = () => act(async () => { saves[0](reply()) })
    const second = WEBHOOK.replace('123456789012345678', '876543210987654321')
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto', webhook: WEBHOOK }))
    render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    await screen.findByText('ROOM01')
    expect(screen.getByRole('button', { name: 'Connecting…' })).toBeDisabled()
    expect(screen.getByLabelText(/Discord webhook/)).toBeDisabled()

    click('Start another league')
    click('Next: Draft')
    click('Next: Invite')
    fireEvent.change(screen.getByLabelText('Your team name'), { target: { value: 'Johto' } })
    fireEvent.change(screen.getByLabelText(/Discord webhook/), { target: { value: second } })
    await late()
    expect(screen.getByLabelText(/Discord webhook/)).toHaveValue(second)
    expect(sessionStorage.getItem('start-league:v1')).toContain(second)

    click('Get invite link')
    await screen.findByText('ROOM02')
    expect(screen.queryByText(/Discord is connected|Discord was not connected/)).not.toBeInTheDocument()
    expect(JSON.parse(fetchMock.mock.lastCall![1].body)).toEqual({ draftWebhook: second })
    expect(fetchMock.mock.lastCall![0]).toBe('/api/draft/uuid-2/discord')
    await act(async () => { saves[1](Response.json({ ok: true })) })
    expect(screen.getByText(/Discord is connected/)).toBeInTheDocument()
  })

  it.each([
    ['success', () => Response.json({ ok: true })],
    ['failure', () => new Response('{}', { status: 503 })],
  ])('keeps the second room on "Connecting" when the first one\'s late Discord %s arrives', async (_, reply) => {
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    const saves = holdDiscordSaves()
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto', webhook: WEBHOOK }))
    render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    await screen.findByText('ROOM01')
    click('Start another league')
    click('Next: Draft')
    click('Next: Invite')
    fireEvent.change(screen.getByLabelText('Your team name'), { target: { value: 'Johto' } })
    fireEvent.change(screen.getByLabelText(/Discord webhook/), { target: { value: WEBHOOK } })
    click('Get invite link')
    await screen.findByText('ROOM02')

    await act(async () => { saves[0](reply()) })
    expect(screen.getByRole('button', { name: 'Connecting…' })).toBeInTheDocument()
    expect(screen.getByLabelText(/Discord webhook/)).toHaveValue(WEBHOOK)
    expect(screen.queryByText(/Discord is connected|Discord was not connected/)).not.toBeInTheDocument()
  })

  /** Holds the create reply; Discord saves answer at once. */
  const holdCreate = () => {
    let reply!: (r: Response) => void
    const held = new Promise<Response>(resolve => { reply = resolve })
    fetchMock.mockImplementation((url: string) => (url === '/api/draft/create' ? held : Promise.resolve(Response.json({ ok: true }))))
    return () => act(async () => { reply(Response.json({ roomCode: 'ABC123', draftUuid: 'uuid-1' })) })
  }
  const startCreating = async (saved: object = {}) => {
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto', ...saved }))
    const view = render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    await screen.findByRole('button', { name: 'Creating…' })
    return view
  }

  it('locks the setup while the room is created, and the invite describes what was sent', async () => {
    const reply = holdCreate()
    await startCreating({ teams: 6 })
    for (const control of [...screen.getAllByRole('button'), ...screen.getAllByRole('textbox')]) expect(control).toBeDisabled()
    // Even an edit that gets past the lock never reaches the invite.
    screen.getByRole('button', { name: 'Back' }).closest('fieldset')!.disabled = false
    click('Back')
    fireEvent.change(screen.getByLabelText('Teams'), { target: { value: '12' } })
    await reply()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).settings.maxTeams).toBe(6)
    expect(screen.getByText(/other 5 coaches/)).toBeInTheDocument()
  })

  it('unlocks the setup when the room could not be created', async () => {
    fetchMock.mockResolvedValue(Response.json({ error: 'Try later' }, { status: 500 }))
    await startCreating()
    expect(await screen.findByText('Try later')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled()
  })

  it('keeps the Discord controls when a refused webhook is cleared, until another one connects', async () => {
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    const second = WEBHOOK.replace('123456789012345678', '876543210987654321')
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => (url === '/api/draft/create'
      ? Response.json({ roomCode: 'ABC123', draftUuid: 'uuid-1' })
      : new Response('{}', { status: String(init.body).includes(second) ? 200 : 503 })))
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto', webhook: WEBHOOK }))
    const { unmount } = render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    await screen.findByText(/Discord was not connected/)
    fireEvent.change(screen.getByLabelText(/Discord webhook/), { target: { value: '' } })
    expect(screen.getByRole('button', { name: 'Connect Discord' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/Discord webhook/), { target: { value: second } })
    click('Connect Discord')
    expect(await screen.findByText(/Discord is connected/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Discord webhook/)).not.toBeInTheDocument()

    unmount()
    render(<LeagueWizard />)
    expect(await screen.findByText(/Discord is connected/)).toBeInTheDocument()
  })

  it('finds the room again when the host left the page while it was created', async () => {
    const reply = holdCreate()
    const { unmount } = await startCreating({ webhook: WEBHOOK })
    unmount()
    await reply()
    render(<LeagueWizard />)
    expect(await screen.findByText('ABC123')).toBeInTheDocument()
    expect(screen.getByText(/Discord is connected/)).toBeInTheDocument()
    expect(sessionStorage.getItem('start-league:v1')).not.toContain('webhooks/')
  })

  it('stays locked for a host who comes back before the room exists, then shows that one room', async () => {
    const reply = holdCreate()
    const { unmount } = await startCreating({ teams: 6, webhook: WEBHOOK })
    unmount()
    render(<LeagueWizard />)
    const submit = await screen.findByRole('button', { name: 'Creating…' })
    expect(submit).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()
    fireEvent.click(submit)
    fireEvent.submit(submit.closest('form')!)

    await reply()
    expect(screen.getByText('ABC123')).toBeInTheDocument()
    expect(screen.getByText(/other 5 coaches/)).toBeInTheDocument()
    expect(await screen.findByText(/Discord is connected/)).toBeInTheDocument()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/draft/create', '/api/draft/uuid-1/discord'])
    expect(sessionStorage.getItem('start-league:v1')).toContain('ABC123')
  })

  it('tells a host who came back that the room failed, and lets them try again', async () => {
    let refuse!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { refuse = resolve }))
    const { unmount } = await startCreating()
    unmount()
    render(<LeagueWizard />)
    await screen.findByRole('button', { name: 'Creating…' })
    await act(async () => { refuse(Response.json({ error: 'Try later' }, { status: 500 })) })
    expect(screen.getByText('Try later')).toBeInTheDocument()
    fetchMock.mockResolvedValue(Response.json({ roomCode: 'ABC123', draftUuid: 'uuid-1' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    expect(await screen.findByText('ABC123')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shows Discord as connected to a host who came back while it was saving', async () => {
    const saves = holdDiscordSaves()
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto', webhook: WEBHOOK }))
    const { unmount } = render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    await screen.findByText('ROOM01')
    unmount()
    render(<LeagueWizard />)
    await screen.findByText('ROOM01')
    await act(async () => { saves[0](Response.json({ ok: true })) })
    expect(screen.getByText(/Discord is connected/)).toBeInTheDocument()
    expect(sessionStorage.getItem('start-league:v1')).not.toContain('webhooks/')
  })

  /** Signed in, room ROOM01 made, its Discord save still waiting; then the host leaves the page. */
  const leaveWhileSaving = async () => {
    const saves = holdDiscordSaves()
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto', webhook: WEBHOOK }))
    const { unmount } = render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    await screen.findByText('ROOM01')
    unmount()
    return saves
  }
  const discordPuts = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/discord')).length

  it('keeps Discord locked for a host who comes back while it is saving, so it is sent once', async () => {
    const saves = await leaveWhileSaving()
    render(<LeagueWizard />)
    const button = await screen.findByRole('button', { name: 'Connecting…' })
    expect(button).toBeDisabled()
    expect(screen.getByLabelText(/Discord webhook/)).toBeDisabled()
    fireEvent.click(button)
    expect(discordPuts()).toBe(1)
    await act(async () => { saves[0](Response.json({ ok: true })) })
    expect(screen.getByText(/Discord is connected/)).toBeInTheDocument()
  })

  it.each([
    ['while the page is open again', false],
    ['before the host comes back', true],
  ])('shows a Discord save that failed %s, and a retry works', async (_, early) => {
    const saves = await leaveWhileSaving()
    const fail = () => act(async () => { saves[0](Response.json({ error: 'Could not save Discord settings.' }, { status: 500 })) })
    if (early) await fail()
    render(<LeagueWizard />)
    await screen.findByText('ROOM01')
    if (!early) await fail()
    expect(screen.getByRole('alert')).toHaveTextContent('Discord was not connected. Could not save Discord settings.')
    expect(screen.getByLabelText(/Discord webhook/)).toHaveValue(WEBHOOK)
    click('Connect Discord')
    expect(discordPuts()).toBe(2)
    await act(async () => { saves[1](Response.json({ ok: true })) })
    expect(screen.getByText(/Discord is connected/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('lets a newer failed save replace an earlier success', async () => {
    const saves = await leaveWhileSaving()
    // An earlier save of this room had worked.
    const saved = JSON.parse(sessionStorage.getItem('start-league:v1')!)
    sessionStorage.setItem('start-league:v1', JSON.stringify({ ...saved, room: { ...saved.room, discord: true } }))
    render(<LeagueWizard />)
    expect(await screen.findByRole('button', { name: 'Connecting…' })).toBeDisabled()
    await act(async () => { saves[0](new Response('{}', { status: 503 })) })
    expect(screen.getByRole('alert')).toHaveTextContent('Discord was not connected')
    expect(screen.queryByText(/Discord is connected/)).not.toBeInTheDocument()
    expect(JSON.parse(sessionStorage.getItem('start-league:v1')!).room.discord).toBeUndefined()
  })

  it('drops the reply and sends no webhook when the account changed meanwhile', async () => {
    const reply = holdCreate()
    const { rerender } = await startCreating({ webhook: WEBHOOK })
    auth.user = { id: 'someone-else', user_metadata: { display_name: 'Gary' } }
    rerender(<LeagueWizard />)
    expect(screen.getByRole('button', { name: 'Next: Draft' })).toBeEnabled()
    await reply()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('ABC123')).not.toBeInTheDocument()
    expect(sessionStorage.getItem('start-league:v1')).not.toMatch(/webhooks|ABC123/)
  })

  it('waits for the suggested budget before it creates the room', async () => {
    let loaded!: (mons: { cost: number }[]) => void
    prices.load.mockReturnValue(new Promise(resolve => { loaded = resolve }))
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    fetchMock.mockResolvedValue(Response.json({ roomCode: 'ABC123', draftUuid: 'uuid-1' }))
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto' }))
    render(<LeagueWizard />)
    expect(await screen.findByRole('button', { name: 'Checking prices…' })).toBeDisabled()
    fireEvent.submit(screen.getByLabelText('Your team name').closest('form')!)
    expect(fetchMock).not.toHaveBeenCalled()
    await act(async () => { loaded(Array.from({ length: 300 }, () => ({ cost: 10 }))) })
    click('Get invite link')
    await screen.findByText('ABC123')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).settings.budgetPerTeam).toBe(90)
  })

  it('shows why a room was not created and stays on the step', async () => {
    auth.user = { id: me, user_metadata: { display_name: 'Ash' } }
    fetchMock.mockResolvedValue(Response.json({ error: 'Team name contains inappropriate language' }, { status: 400 }))
    sessionStorage.setItem('start-league:v1', JSON.stringify({ step: 3, teamName: 'Kanto' }))
    render(<LeagueWizard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Get invite link' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('inappropriate')
    expect(screen.getByLabelText('Your team name')).toHaveValue('Kanto')
  })
})
