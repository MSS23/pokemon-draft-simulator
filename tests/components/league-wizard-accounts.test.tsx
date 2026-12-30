/** The saved wizard can hold a Discord webhook: it follows one account and is gone when that account signs out. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

let session: { isLoaded: boolean; user: { id: string } | null }
vi.mock('@clerk/nextjs', () => ({ useUser: () => session, useClerk: () => ({}) }))
vi.mock('@/lib/analytics', () => ({ analytics: { draftCreated: vi.fn(), inviteCopied: vi.fn() } }))
vi.mock('@/lib/pokemon-api', () => ({ fetchPokemonForFormat: async () => Array.from({ length: 300 }, () => ({ cost: 10 })) }))

import { LeagueWizard } from '@/components/start-league/LeagueWizard'
import { AuthProvider } from '@/contexts/AuthContext'

const KEY = 'start-league:v1'
const WEBHOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnop'
const LOADING = undefined
const as = (id: string | null | undefined, page = <LeagueWizard />) => {
  session = { isLoaded: id !== LOADING, user: id ? { id } : null }
  return <AuthProvider>{page}</AuthProvider>
}
const elsewhere = <p>Another page</p>
const webhook = () => screen.getByLabelText<HTMLInputElement>(/Discord webhook/).value
const typeWebhook = () => fireEvent.change(screen.getByLabelText(/Discord webhook/), { target: { value: WEBHOOK } })
const atStep3 = (extra: object = {}) => sessionStorage.setItem(KEY, JSON.stringify({ step: 3, teamName: 'Kanto', ...extra }))

beforeEach(() => sessionStorage.clear())
afterEach(cleanup)

it('keeps a signed-out setup through sign-in and a refresh', async () => {
  atStep3()
  const first = render(as(null))
  typeWebhook()
  first.unmount()
  const back = render(as(LOADING))
  await act(async () => back.rerender(as('user_a')))
  expect(webhook()).toBe(WEBHOOK)
  expect(screen.getByLabelText('Your team name')).toHaveValue('Kanto')
  back.unmount()
  render(as('user_a'))
  expect(webhook()).toBe(WEBHOOK)
})

it('clears the screen and the saved copy when the account signs out or changes', async () => {
  for (const next of [null, 'user_b']) {
    atStep3({ owner: 'user_a' })
    const { rerender, unmount } = render(as('user_a'))
    typeWebhook()
    await act(async () => rerender(as(next)))
    expect(screen.getByRole('radio', { name: /^Pokémon Champions/ })).toBeInTheDocument()
    expect(sessionStorage.getItem(KEY)).not.toMatch(/webhooks|Kanto/)
    unmount()
  }
})

it('clears it when the sign-out happens on another page, however the session ended', async () => {
  atStep3({ webhook: WEBHOOK })
  const { rerender } = render(as('user_a', elsewhere))
  await act(async () => rerender(as(null, elsewhere)))
  expect(sessionStorage.getItem(KEY)).toBeNull()
})

it('shows nothing of an account\'s setup until the session is known', async () => {
  atStep3({ owner: 'user_a', webhook: WEBHOOK, room: { code: 'ABC123', draftId: 'd1' } })
  const { rerender } = render(as(LOADING))
  expect(screen.getByText(/Loading your setup/)).toBeInTheDocument()
  await act(async () => rerender(as('user_b')))
  expect(screen.queryByText('ABC123')).toBeNull()
  expect(sessionStorage.getItem(KEY)).not.toMatch(/webhooks|ABC123/)
})
