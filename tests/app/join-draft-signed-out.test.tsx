import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const { params, inviteViewedSignedOut, inviteViewed, inviteSignupClicked } = vi.hoisted(() => ({
  params: { value: 'code=abc123' }, inviteViewedSignedOut: vi.fn(), inviteViewed: vi.fn(), inviteSignupClicked: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(params.value),
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest} onClick={(e) => { e.preventDefault(); (rest as { onClick?: () => void }).onClick?.() }}>{children}</a>
  ),
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/analytics', () => ({ analytics: { inviteViewedSignedOut, inviteViewed, inviteSignupClicked, joinFailed: vi.fn() } }))

import JoinDraftPage, { generateMetadata } from '@/app/join-draft/page'

const RETURN = encodeURIComponent('/join-draft?code=ABC123')

describe('JoinDraftPage signed out', () => {
  beforeEach(() => {
    params.value = 'code=abc123'
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      currentTeams: 3, maxTeams: 8, draftType: 'snake', status: 'waiting', createdBy: 'Secret Host',
    }), { status: 200 })))
  })

  it('shows the invite summary without names and says an account is needed', async () => {
    render(<JoinDraftPage />)
    expect(await screen.findByText('3/8 seats filled')).toBeTruthy()
    expect(screen.getByText('Snake draft')).toBeTruthy()
    expect(screen.getByText('Open for players')).toBeTruthy()
    expect(screen.getByText('ABC123')).toBeTruthy()
    expect(screen.getByText(/need a free account to join/i)).toBeTruthy()
    expect(screen.queryByText(/Secret Host/)).toBeNull()
    expect(screen.queryByText(/must be signed in/i)).toBeNull()
    expect(fetch).toHaveBeenCalledWith('/api/draft/join?roomCode=abc123')
    expect(inviteViewedSignedOut).toHaveBeenCalledWith({ roomCode: 'ABC123' })
    // Sent from an effect after the summary is on screen.
    await waitFor(() => expect(inviteViewed).toHaveBeenCalledWith({ roomCode: 'ABC123', signedIn: false, status: 'waiting', full: false }))
  })

  it('lets visitors with a code preview a room before sign-in and correct it without a stale summary', async () => {
    params.value = ''
    render(<JoinDraftPage />)
    const code = screen.getByRole('textbox', { name: 'Room code' })
    const lookup = screen.getByRole('button', { name: 'Find room' })
    await userEvent.type(code, 'ab')
    expect(lookup).toBeDisabled()
    expect(fetch).not.toHaveBeenCalled()
    await userEvent.type(code, 'c123{enter}')
    expect(await screen.findByText('3/8 seats filled')).toBeVisible()
    expect(screen.getByRole('link', { name: 'I have an account' })).toHaveAttribute('href', `/sign-in?redirect_url=${RETURN}`)
    await userEvent.clear(code)
    expect(screen.queryByText('3/8 seats filled')).toBeNull()
    vi.mocked(fetch).mockResolvedValueOnce(new Response('{}', { status: 503 }))
    await userEvent.type(code, 'zzz111{enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i)
    expect(screen.queryByText(/not found/i)).toBeNull()
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({
      currentTeams: 4, maxTeams: 4, status: 'waiting', hasPassword: true,
    })))
    await userEvent.click(lookup)
    expect(await screen.findByText('Full')).toBeVisible()
    expect(screen.queryByText('Open for players')).toBeNull()
    expect(screen.getByText(/password required/i)).toBeVisible()
  })

  it('links sign-up and sign-in back to this invite, preserving the code', async () => {
    render(<JoinDraftPage />)
    const signUp = await screen.findByRole('link', { name: /create free account to join/i })
    const signIn = screen.getByRole('link', { name: /i have an account/i })
    expect(signUp.getAttribute('href')).toBe(`/sign-up?redirect_url=${RETURN}`)
    expect(signIn.getAttribute('href')).toBe(`/sign-in?redirect_url=${RETURN}`)
    await userEvent.click(signUp)
    expect(inviteSignupClicked).toHaveBeenCalledWith({ roomCode: 'ABC123', action: 'sign_up' })
  })
})

describe('join-draft generateMetadata', () => {
  it('sets the invite OG image when a code is present', async () => {
    const meta = await generateMetadata({ searchParams: Promise.resolve({ code: 'abc123' }) })
    expect(meta.title).toEqual({ absolute: 'Join a Pokémon draft on DraftPokemon' })
    expect(meta.openGraph?.images).toEqual([{ url: '/api/og/invite?code=ABC123', width: 1200, height: 630 }])
    expect(meta.twitter?.images).toEqual(['/api/og/invite?code=ABC123'])
  })

  it('falls back to the layout metadata for a missing or bad code', async () => {
    expect(await generateMetadata({ searchParams: Promise.resolve({}) })).toEqual({})
    expect(await generateMetadata({ searchParams: Promise.resolve({ code: '<script>' }) })).toEqual({})
  })
})
