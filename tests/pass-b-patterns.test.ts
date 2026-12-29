import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// shortcut: reads source text, not rendered layout; replace with a Playwright check if these screens get a spec.
const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(f => /\.tsx?$/.test(f)).map(f => ({ path: f.replaceAll('\\', '/'), text: readFileSync(join('src', f), 'utf8') }))
const offenders = (bad: RegExp) => files.filter(f => bad.test(f.text)).map(f => f.path)
const source = (path: string) => files.find(f => f.path === path)!.text

describe('patterns that must not come back', () => {
  it('no filled red button for saying no to a trade', () => {
    expect(offenders(/<Button[^>]*variant="destructive"(?:(?!<\/Button>)[\s\S])*\b(?:Veto|Decline|Reject)\b/)).toEqual([])
  })

  it('no wizard choice throws away a typed budget', () => {
    expect(source('components/start-league/LeagueWizard.tsx')).not.toMatch(/budget: null \}/)
  })

  it('no auto-pick notice is worked out from a local clock', () => {
    expect(offenders(/attemptedPickRef/)).toEqual([])
    expect(source('hooks/useOwnAutoPicks.ts')).not.toMatch(/Date\.now|timeRemaining|timedOut/)
  })

  it('no public row says which picks the server made', () => {
    expect(offenders(/settings\??\.autoPicks|autoPicks:/)).toEqual([])
  })

  it('browser code changes drafts.settings through changeDraftSettings only', () => {
    // An update of drafts with a settings value: spread from a copy, or passed on.
    expect(offenders(/from\('drafts'\)\)?\s*\.update\((?:\{[^}]*\bsettings\b|next)/)).toEqual(['lib/league-rules/settings-write.ts'])
  })

  it('the results page loads the schedule once and hands it down', () => {
    expect(source('app/draft/[id]/results/page.tsx')).toMatch(/<SeasonActions[^>]*resolved=\{\{ league, season \}\}/)
  })

  it('the sticky league bar ends in a fade on desktop that takes no clicks', () => {
    const bar = source('components/league/LeagueNav.tsx').match(/<div data-league-nav[^>]*>/)?.[0] ?? ''
    for (const c of ['md:after:absolute', 'md:after:top-full', 'md:after:bg-gradient-to-b', 'md:after:from-background', 'md:after:pointer-events-none']) expect(bar).toContain(c)
  })
})
