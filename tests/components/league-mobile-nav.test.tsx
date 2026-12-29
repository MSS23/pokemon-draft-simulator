import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LeagueNav } from '@/components/league/LeagueNav'

const nav = vi.hoisted(() => ({ push: vi.fn(), path: '/league/cup' }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'cup' }),
  usePathname: () => nav.path,
  useRouter: () => nav,
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/lib/league-service', () => ({ LeagueService: {} }))
vi.mock('@/lib/notifications', () => ({ notify: { error: vi.fn() } }))

afterEach(() => {
  cleanup()
  nav.path = '/league/cup'
  nav.push.mockClear()
})

describe('League navigation', () => {
  it('keeps participant tools out of the spectator view', () => {
    render(<LeagueNav leagueName="Cup" hasMatchResults isCommissioner={false} />)
    expect(screen.getByText('Viewing only')).toBeTruthy()
    expect(screen.getByText('Power rankings')).toBeTruthy()
    expect(screen.queryByText('Prep')).toBeNull()
    expect(screen.queryByText('Trades')).toBeNull()
    expect(screen.queryByText('More')).toBeNull()
  })

  it('respects disabled trades on the schedule page', () => {
    nav.path += '/schedule'
    render(<LeagueNav leagueName="Cup" isMember hasMatchResults={false} isCommissioner={false} settings={{ enableTrades: false }} />)
    expect(screen.getByText('Schedule').getAttribute('aria-current')).toBe('page')
    expect(screen.getByText('Prep')).toBeTruthy()
    expect(screen.queryByText('Trades')).toBeNull()
    expect(screen.queryByText('Free agency')).toBeNull()
  })

  it('shows the active destination in the menu and routes commissioners to admin', async () => {
    nav.path += '/free-agents'
    render(<LeagueNav leagueName="Cup" isMember hasMatchResults isCommissioner />)
    const trigger = screen.getAllByRole('button', { name: 'Free agency' }).find(button => button.hasAttribute('aria-haspopup'))
    expect(trigger).toBeTruthy()
    fireEvent.keyDown(trigger!, { key: 'Enter' })
    const admin = await screen.findByRole('menuitem', { name: 'Admin' })
    expect(screen.getByRole('menuitem', { name: 'Free agency' }).getAttribute('aria-current')).toBe('page')
    fireEvent.click(admin)
    expect(nav.push).toHaveBeenCalledWith('/league/cup/admin')
  })
})
