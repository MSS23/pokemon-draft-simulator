import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const { inviteViewedSignedOut, inviteSignupClicked } = vi.hoisted(() => ({
  inviteViewedSignedOut: vi.fn(), inviteSignupClicked: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams('code=abc123'),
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
vi.mock('@/lib/analytics', () => ({ analytics: { inviteViewedSignedOut, inviteSignupClicked } }))

import JoinDraftPage, { generateMetadata } from '@/app/join-draft/page'

const RETURN = encodeURIComponent('/join-draft?code=ABC123')

describe('JoinDraftPage signed out', () => {
  beforeEach(() => {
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
