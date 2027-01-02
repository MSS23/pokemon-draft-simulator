/** Unsent create-draft input survives a reload, for the account that typed it and nobody else. */
import { beforeEach, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CreateDraft } from '@/app/create-draft/CreateDraft'
import { readSetup } from '@/app/create-draft/saved-setup'
import { DEFAULT_LEAGUE_RULES } from '@/app/create-draft/league-rules'
import { DEFAULT_TIER_CONFIG } from '@/lib/tier-utils'
import { USAGE_PRICING_TEMPLATES } from '@/lib/usage-pricing-templates'

const auth = vi.hoisted(() => ({ user: null as null | object, loading: true }))
const nav = vi.hoisted(() => ({ query: '', push: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push }), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock('next/dynamic', async () => {
  const { CreateDraftForm } = await import('@/app/create-draft/CreateDraftForm')
  return { default: () => CreateDraftForm }
})
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/analytics', () => ({ analytics: { draftCreated: vi.fn() } }))
vi.mock('@/lib/pokemon-api', () => ({ fetchPokemonForFormat: async () => Array.from({ length: 250 }, () => ({ cost: 1 })) }))

const client = new QueryClient()
const page = (account: string) => <QueryClientProvider client={client}><CreateDraft signedIn account={account} /></QueryClientProvider>
const signIn = (id: string | null) => Object.assign(auth, { user: id && { id, user_metadata: { display_name: id } }, loading: false })
const click = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const saved = (id = 'ash') => localStorage.getItem(`unsent:${id}:create-draft`)
const notice = () => screen.getByText(/did not finish/)
/** Fills everything in and stops on the Review step. */
const fillIn = async () => {
  await click('Custom Draft')
  await click('Points Draft')
  await click('Next')
  await userEvent.type(screen.getByLabelText('Team Name'), 'Indigo')
  await click('Next')
  await click('Next')
  await userEvent.type(screen.getByLabelText('Password (optional)'), 'hunter2')
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); nav.push.mockClear(); nav.query = ''; signIn('ash'); vi.stubGlobal('scrollTo', vi.fn()) })

it('comes back after a reload, without the password and before Clerk answers', async () => {
  const first = render(page('ash'))
  await fillIn()
  first.unmount()
  expect(saved()).toContain('Indigo')
  expect(saved()).not.toContain('hunter2')

  Object.assign(auth, { user: null, loading: true })
  const second = render(page('ash'))
  expect(screen.getByText('Indigo')).toBeVisible()
  expect(screen.getByLabelText('Password (optional)')).toHaveValue('')
  expect(notice()).toHaveTextContent('type it again')
  // A second reload still tells that a password is missing.
  second.unmount()
  render(page('ash'))
  expect(notice()).toHaveTextContent('type it again')
  await userEvent.type(screen.getByLabelText('Password (optional)'), 'x')
  expect(notice()).not.toHaveTextContent('type it again')
})

it('is never shown to another account, on a new page or when the account changes on this one', async () => {
  const view = render(page('ash'))
  await fillIn()
  signIn('brock')
  view.rerender(page('ash')) // the server render still names the old account
  expect(screen.queryByText('Indigo')).toBeNull()
  expect(screen.getByRole('button', { name: 'Custom Draft' })).toBeVisible()
  expect(saved('brock')).toBeNull()
  view.unmount()
  render(page('brock'))
  expect(screen.queryByText(/did not finish/)).toBeNull()
  expect(saved()).toContain('Indigo') // still there for its own account
})

it('Start over empties the form and the save', async () => {
  const first = render(page('ash'))
  await fillIn()
  first.unmount()
  render(page('ash'))
  await click('Start over')
  expect(screen.getByRole('button', { name: 'Custom Draft' })).toBeVisible()
  expect(screen.queryByText(/did not finish/)).toBeNull()
  expect(saved()).toBeNull()
})

it('is kept when creating fails and removed once the room is made', async () => {
  const fetch = vi.fn(async () => new Response('{"error":"Failed to create draft"}', { status: 500 }))
  vi.stubGlobal('fetch', fetch)
  render(page('ash'))
  await fillIn()
  await click('Create Draft Room')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Create Draft Room' })).toBeEnabled())
  expect(saved()).toContain('Indigo')
  fetch.mockImplementation(async () => new Response('{"roomCode":"ABC123"}'))
  await click('Create Draft Room')
  await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/draft/abc123?isHost=true'))
  expect(saved()).toBeNull()
})

it('a success that comes late leaves what another tab has typed since', async () => {
  let answer = (_: Response) => {}
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(r => { answer = r })))
  render(page('ash'))
  await fillIn()
  await click('Create Draft Room')
  const other = saved()!.replace('Indigo', 'Johto')
  localStorage.setItem('unsent:ash:create-draft', other)
  await act(async () => answer(new Response('{"roomCode":"ABC123"}')))
  await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/draft/abc123?isHost=true'))
  expect(saved()).toBe(other)
})

it('makes no room without the lost password until the host asks for it a second time', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"roomCode":"ABC123"}'))
  vi.stubGlobal('fetch', fetch)
  const first = render(page('ash'))
  await fillIn()
  first.unmount()
  render(page('ash'))
  await click('Create Draft Room')
  expect(fetch).not.toHaveBeenCalled()
  await click('Create Draft Room')
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  expect(JSON.parse(fetch.mock.calls[0][1].body as string).password).toBeNull()
})

it('sends one token per attempt, stores nothing of the setup with it, and takes no second tap after a success', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"error":"Your room is still being created. Wait a few seconds, then try again.","pending":true}', { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  const tokens = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string).attempt as string)
  const create = async (times: number) => { await click('Create Draft Room'); await waitFor(() => expect(fetch).toHaveBeenCalledTimes(times)); await waitFor(() => expect(screen.getByRole('button', { name: 'Create Draft Room' })).toBeEnabled()) }
  render(page('ash'))
  await fillIn()
  await create(1)
  await create(2)
  await userEvent.type(screen.getByLabelText('Password (optional)'), '!')
  await create(3)
  const [first, second, third] = tokens() // the server tells a changed setup apart by its body
  expect(first).toMatch(/^[0-9a-f-]{36}$/)
  expect(second).toBe(first)
  expect(third).toBe(first)
  expect(JSON.parse(sessionStorage.getItem('create-attempt:ash:create-draft')!)).toEqual({ token: first })
  fetch.mockImplementation(async () => new Response('{"roomCode":"ABC123"}'))
  await click('Create Draft Room')
  await waitFor(() => expect(nav.push).toHaveBeenCalled())
  expect(screen.getByRole('button', { name: 'Creating...' })).toBeDisabled()
})

it('offers a reload on the last step when Clerk never answers', async () => {
  render(page('ash'))
  await fillIn()
  vi.useFakeTimers()
  try {
    Object.assign(auth, { user: null, loading: true })
    render(page('ash'))
    expect(screen.getAllByRole('button', { name: 'Checking your account…' })[0]).toBeDisabled()
    act(() => { vi.advanceTimersByTime(11_000) })
    expect(screen.getByRole('alert')).toHaveTextContent('Your setup is kept')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  } finally { vi.useRealTimers() }
})

const initial = { formatId: 'vgc-reg-md', teamName: '', isPublic: false, password: '', useCustomFormat: false }
it('a damaged or older save never breaks the form', () => {
  for (const raw of [null, 'x', 7]) expect(readSetup(raw, initial, null)).toBeNull()
  const read = readSetup({ step: 9, formData: { teamName: 5, formatId: 'gone', isPublic: 'yes', password: 'p' }, tierConfig: 'x', customPricing: { a: 'b' }, selectedTemplateId: 'gone', leagueRules: { priceCaps: [null, { minCost: '3' }], power: 4 } }, initial, null)!
  expect(read).toMatchObject({ step: 0, formData: initial, tierConfig: DEFAULT_TIER_CONFIG, customPricing: null, selectedTemplateId: null })
  expect(read.leagueRules.priceCaps).toEqual([{ maxCount: '', minCost: '', maxCost: '' }, { maxCount: '', minCost: '3', maxCost: '' }])
  expect(read.leagueRules.power.complexBans).toEqual(DEFAULT_LEAGUE_RULES.power.complexBans)
})

it('a link with another format wins over the saved one, a reload of the same link does not', () => {
  const raw = { formatParam: 'vgc-reg-mc', formData: { ...initial, formatId: 'vgc-reg-mb' } }
  const asked = { ...initial, formatId: 'vgc-reg-mc' }
  expect(readSetup(raw, asked, 'vgc-reg-mc')!.formData.formatId).toBe('vgc-reg-mb')
  expect(readSetup({ ...raw, formatParam: null }, asked, 'vgc-reg-mc')!.formData.formatId).toBe('vgc-reg-mc')
})

it('a link with another format drops the saved custom pool, its tiers and its template', () => {
  const raw = {
    formatParam: null, formData: { ...initial, useCustomFormat: true }, customPricing: { pikachu: 9 }, selectedTemplateId: USAGE_PRICING_TEMPLATES[0].id,
    tierConfig: [{ ...DEFAULT_TIER_CONFIG[0], label: 'From the pool' }],
  }
  expect(readSetup(raw, initial, null)).toMatchObject({ customPricing: { pikachu: 9 }, selectedTemplateId: USAGE_PRICING_TEMPLATES[0].id, formData: { useCustomFormat: true } })
  expect(readSetup(raw, { ...initial, formatId: 'vgc-reg-mc' }, 'vgc-reg-mc')).toMatchObject({
    customPricing: null, selectedTemplateId: null, tierConfig: DEFAULT_TIER_CONFIG, formData: { useCustomFormat: false, formatId: 'vgc-reg-mc' },
  })
})
