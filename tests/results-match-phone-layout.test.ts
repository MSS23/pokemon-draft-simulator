import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

// Source-level guards for phone layout bugs seen at 375 px on 2026-12-11.
// shortcut: checks class names in source, not rendered layout; replace with a Playwright check if these pages get a spec.
const read = (p: string) => readFileSync(p, 'utf8')

describe('results and match pages on phones', () => {
  const results = read('src/app/draft/[id]/results/page.tsx')

  it('results: the Home breadcrumb icon link has an accessible name', () => {
    expect(results).toMatch(/<Link href="\/" aria-label="Home"/)
  })

  it('results: nothing in the header is absolutely positioned (a back button once covered the title)', () => {
    expect(results).not.toMatch(/\babsolute\b/)
  })

  it('results: Pokemon names are not re-capitalised by CSS', () => {
    expect(results).not.toMatch(/capitalize">\s*\{formatPokemonName/)
  })

  it('results: the action buttons wrap instead of overflowing the page', () => {
    expect(read('src/components/draft/DraftResults.tsx')).toMatch(/flex flex-wrap justify-center gap-2 mt-4/)
  })

  it('match: team names wrap to two lines instead of truncating', () => {
    const match = read('src/app/match/[id]/page.tsx')
    expect(match).not.toMatch(/tracking-tight mb-2 truncate/)
    expect(match.match(/tracking-tight mb-2 line-clamp-2 break-words/g)?.length).toBe(2)
  })
})
