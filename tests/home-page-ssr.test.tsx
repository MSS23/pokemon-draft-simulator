import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'

// Server render of the home page with auth still loading (Clerk not ready).
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: true }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

import Home from '@/app/page'

describe('home page server HTML', () => {
  const html = renderToStaticMarkup(<Home />)

  it('contains the headline and signed-out CTAs while auth loads (no spinner)', () => {
    expect(html).toContain('<h1')
    expect(html).toContain('Draft your team.')
    expect(html).toContain('href="/mock-draft?quick=1"')
    expect(html).toContain('href="/start-league"')
    expect(html).toContain('href="/demo/pallet-town"')
    expect(html).toContain('href="/join-draft"')
    expect(html).toContain('href="/mock-draft?slot=1&amp;start=1"')
    expect(html).not.toContain('animate-spin')
  })

  it('does not hide the h1 behind opacity:0', () => {
    const h1 = html.slice(html.indexOf('<h1'), html.indexOf('>', html.indexOf('<h1')))
    expect(h1).not.toMatch(/opacity/)
    expect(h1).not.toContain('fade-in')
  })

  it('has one primary call to action and three real share cards', () => {
    const primary = [...html.matchAll(/<a [^>]*class="([^"]*)"[^>]*>/g)].filter(([, cls]) => /(^| )bg-primary( |$)/.test(cls))
    expect(primary).toHaveLength(1)
    expect(primary[0][0]).toContain('/mock-draft?quick=1')
    const cards = [...html.matchAll(/<canvas[^>]*aria-label="([^"]*)"/g)].map(m => m[1])
    expect(cards).toHaveLength(3)
    expect(cards.every(alt => alt.includes('Pallet Pioneers'))).toBe(true)
  })

  it('makes no "no signup" claims', () => {
    expect(html).not.toMatch(/no signup|no account|as a guest|signup wall/i)
  })
})
