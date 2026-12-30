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
    for (const c of ['md:after:absolute', 'md:after:top-[calc(100%+1px)]', 'md:after:bg-gradient-to-b', 'md:after:from-background', 'md:after:from-25%', 'md:after:h-4', 'md:after:pointer-events-none', 'bg-background']) expect(bar.split(/[\s"]+/)).toContain(c)
  })

  it('no full-width sticky or fixed bar lets the page show through', () => {
    const seeThrough = files.flatMap(f => [...f.text.matchAll(/(["'`])([^"'`\n]*)\1/g)].map(m => m[2]).filter(c =>
      /\b(?:sticky|fixed)\b/.test(c) && /\b(?:inset-x-0|w-full)\b/.test(c) && /\bbg-(?:background|card|muted|popover)\/\d/.test(c)).map(() => f.path))
    expect(seeThrough).toEqual([])
  })

  it('the reconnect banner is in the page flow, in one slot with the presence row, and never hides the clock', () => {
    expect(source('components/draft/room/ReconnectingBanner.tsx')).not.toMatch(/['"\s](?:absolute|fixed)\s(?!after)(?:inset|top)/)
    const page = source('app/draft/[id]/page.tsx')
    expect(page).toMatch(/<div data-connection-slot className=\{cn\('mb-1 h-9 [^>]*>\s*\{roomDown\s*\? <ReconnectingBanner[^\n]*\n\s*: <PresenceRow className="h-full/)
    expect(page).not.toMatch(/needsSnapshot && ['"]invisible|needsSnapshot && <OnTheClockHero/)
  })

  it('one connection pill: nothing else turns the channel status into words or colours', () => {
    expect(offenders(/DraftConnectionStatusBadge|ConnectionIndicator|isConnected \? ['"](?:Live|bg-green)/)).toEqual([])
    expect(source('app/draft/[id]/page.tsx')).toMatch(/draftState\.status !== 'drafting' && \(\s*<Badge[^\n]*draftStatusBadgeLabel/)
  })

  it('no chevron lies on a scrolling row without a solid strip behind it', () => {
    expect(offenders(/<Chevron(?:Right|Left)[^>]*\bpeer-data-/)).toEqual([])
    const demo = source('components/demo/DemoLeague.tsx')
    expect(demo).toMatch(/w-6 bg-gradient-to-l from-background to-transparent" \/>\s*<div data-solid className="[^"]*\bw-8\b[^"]*\bbg-background\b[^"]*"><Chevron/)
    expect(demo).toMatch(/activeKey=\{section\}[^>]*\bscroll-pr-16\b/)
  })

  it('the wizard budget is one line, never two numbers in two sentences', () => {
    expect(offenders(/Use \$\{fill\} or more|Suggested: \$\{|Yours: \$\{/)).toEqual([])
  })
})
