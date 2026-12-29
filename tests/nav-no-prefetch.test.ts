import { describe, it, expect } from 'vitest'
import { noPrefetch } from '@/components/layout/SidebarLink'

describe('nav links do not prefetch Clerk-protected routes (regression: "Failed to fetch RSC payload" on every signed-out page)', () => {
  it('turns prefetch off for protected routes and their children', () => {
    for (const href of ['/dashboard', '/settings', '/profile', '/admin', '/my-drafts', '/dashboard/x', '/dashboard?view=leagues']) {
      expect(noPrefetch(href)).toBe(false)
    }
  })
  it('keeps the default for public routes', () => {
    for (const href of ['/', '/create-draft', '/mock-draft', '/formats', '/dashboards']) {
      expect(noPrefetch(href)).toBeUndefined()
    }
  })
})

describe('commissioner check on a league whose draft is gone', () => {
  it('uses maybeSingle so a missing draft is not a 406 console error on every league page', async () => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const src = readFileSync(path.join(__dirname, '..', 'src', 'lib', 'league-service.ts'), 'utf8')
    const at = src.indexOf(".eq('id', league.draftId)")
    expect(at).toBeGreaterThan(-1)
    const query = src.slice(at, at + 80)
    expect(query).toContain('.maybeSingle()')
  })
})

describe('icon-only buttons have an accessible name', () => {
  it('league back button and watch-drafts refresh are labelled', async () => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const read = (f: string) => readFileSync(path.join(__dirname, '..', f), 'utf8')
    expect(read('src/components/league/LeagueNav.tsx')).toContain('aria-label="Back to dashboard"')
    expect(read('src/app/watch-drafts/page.tsx')).toContain('aria-label="Refresh drafts"')
  })
})
