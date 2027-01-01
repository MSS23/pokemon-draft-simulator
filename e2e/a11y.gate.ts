import { AxeBuilder } from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { mockDraft, ROOM } from './draft-fixture'
import { blockRemote, stubClerk } from './gate-page'
import { LEAGUE_ID, MY_TEAM, mockLeague, NEXT_MATCH, PLAYED_MATCH } from './league-fixture'

// Every page: one h1 that names it, no skipped heading level, and no serious or critical axe finding,
// at two widths in light and dark. Each page is loaded once, then resized and switched between themes.
type Screen = { name: string; path: string; h1: RegExp; setup?: (page: Page) => Promise<unknown>; /** One width, light only. */ once?: boolean; retry?: boolean; room?: boolean }

const league = (path: string) => `/league/${LEAGUE_ID}${path}`
const visitor = (page: Page) => stubClerk(page, null)
const coach = async (page: Page) => { await stubClerk(page, 'gate'); await mockLeague(page, { signedIn: true }) }
const commissioner = async (page: Page) => { await stubClerk(page, 'gate'); await mockLeague(page, { signedIn: true, commissioner: true }) }
const draft = (options?: Parameters<typeof mockDraft>[1]) => async (page: Page) => { await visitor(page); await mockDraft(page, options) }
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
const empty = async (page: Page) => {
  await stubClerk(page, 'gate')
  await page.route('http://127.0.0.1:9/rest/v1/**', (route) => route.fulfill({ headers, json: route.request().headers().accept?.includes('vnd.pgrst.object') ? null : [] }))
}
const broken = async (page: Page) => {
  await stubClerk(page, 'gate')
  await page.route('http://127.0.0.1:9/rest/v1/**', (route) => route.fulfill({ headers, status: 400, json: { message: 'down' } }))
}

const PICKS = ['Garchomp 445', 'Sylveon 700', 'Gengar 94', 'Dragonite 149', 'Tyranitar 248', 'Arcanine 59', 'Gyarados 130', 'Snorlax 143'].map((p) => ({ name: p.split(' ')[0], id: p.split(' ')[1], cost: 20 }))

const SCREENS: Screen[] = [
  { name: 'home', path: '/', h1: /draft your team/i },
  { name: 'vgc-draft', path: '/vgc-draft', h1: /^1v1 VGC Draft$/ },
  { name: 'join-draft', path: '/join-draft', h1: /join a pokémon draft/i },
  { name: 'start-league', path: '/start-league', h1: /^start a league$/i },
  { name: 'sign-in', path: '/sign-in', h1: /sign in/i },
  { name: 'sign-up', path: '/sign-up', h1: /create your/i },
  { name: 'mock-draft', path: '/mock-draft', h1: /mock draft/i },
  ...[['', 'Standings'], ['/schedule', 'Schedule'], ['/teams', 'Teams'], ['/prep', 'Prep'], ['/bracket', 'Bracket'], ['/recap', 'Draft recap']].map(([s, page]) => (
    { name: `demo-${page}`, path: `/demo/pallet-town${s}`, h1: new RegExp(`^Pallet Town League ?: ${page}$`) }
  )),
  ...[['', 'Home'], ['/schedule', 'Schedule'], ['/weekly-results', 'Results'], ['/prep', 'Prep'], ['/teams', 'Teams'], [`/team/${MY_TEAM}`, 'My team'],
    ['/trades', 'Trades'], ['/free-agents', 'Free agency'], ['/stats', 'Stats'], ['/rankings', 'Power Rankings']].map(([s, page]) => (
    { name: `league-${page}`, path: league(s), h1: new RegExp(page === 'Home' ? '^Gate League$' : `^Gate League ?: ${page}$`), setup: coach }
  )),
  { name: 'league-Commissioner tools', path: league('/admin'), h1: /^Gate League ?: Commissioner tools$/, setup: commissioner },
  ...[['preview', `/matchup/${NEXT_MATCH}`], ['recap', `/matchup/${PLAYED_MATCH}`], ['report', `/matchup/${NEXT_MATCH}/report`], ['score', `/matchup/${NEXT_MATCH}/score`]].map(([page, s]) => (
    { name: `match-${page}`, path: league(s), h1: / vs /, setup: coach }
  )),
  // Nothing found: the page says so in its h1. The other league pages leave a league that is not there.
  ...[['home', ''], ['prep', '/prep'], ['teams', '/teams']].map(([page, s]) => (
    { name: `missing-${page}`, path: league(s), h1: /not found|could not/i, setup: empty, once: true }
  )),
  // The database fails: an error with a retry, never "not found" and never another page.
  ...[['home', ''], ['schedule', '/schedule'], ['results', '/weekly-results'], ['prep', '/prep'], ['teams', '/teams'], ['team', `/team/${MY_TEAM}`], ['trades', '/trades'],
    ['free-agents', '/free-agents'], ['stats', '/stats'], ['rankings', '/rankings'], ['admin', '/admin'], ['match', `/matchup/${NEXT_MATCH}`],
    ['report', `/matchup/${NEXT_MATCH}/report`], ['score', `/matchup/${NEXT_MATCH}/score`]].map(([page, s]) => (
    { name: `failed-${page}`, path: league(s), h1: /could not|couldn.t|failed|^trades$|^stats$|^commissioner tools$/i, setup: broken, once: true, retry: true }
  )),
  ...([['setup', { status: 'setup' }], ['active', {}], ['paused-auction', { status: 'paused', auction: true, secondsLeft: 25 }], ['completed', { status: 'completed', drafted: PICKS, turn: 25 }]] as const).flatMap(([state, options]) => [
    { name: `draft-${state}`, path: `/draft/${ROOM}`, h1: /./, room: true, setup: draft(options as Parameters<typeof mockDraft>[1]) },
    { name: `spectate-${state}`, path: `/spectate/${ROOM}`, h1: /./, room: true, setup: draft(options as Parameters<typeof mockDraft>[1]) },
  ]),
]

const headings = (page: Page) => page.locator('h1, h2, h3, h4, h5, h6').evaluateAll((els) => els
  .filter((el) => el.checkVisibility()).map((el) => ({ level: Number(el.tagName[1]), text: el.textContent!.trim() })))

for (const { name, path, h1, setup = visitor, once, retry, room } of SCREENS) {
  test(`a11y ${name}`, async ({ page, baseURL }) => {
    test.setTimeout(90_000) // four axe runs on a long page
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 844 })
    await blockRemote(page, baseURL)
    await setup(page)
    await page.goto(path, { waitUntil: 'domcontentloaded' })
    await page.addStyleTag({ content: '*, ::before, ::after { transition: none !important }' }) // no colour is read half way
    // Soft: a page with the wrong h1 is still checked for the rest.
    await expect.soft(page.getByRole('heading', { level: 1, name: h1 })).toHaveCount(1, { timeout: 15_000 }) // useQuery retries for 7 s
    // A team of the room: its loading screen has an h1 too.
    if (room) await expect(page.getByText('Moss Giants').filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 })
    if (retry) await expect.soft(page.getByRole('button', { name: /try again|retry/i }).first()).toBeVisible()
    await page.waitForTimeout(500) // late panels

    const found = new Set<string>()
    for (const width of once ? [390] : [390, 1280]) {
      await page.setViewportSize({ width, height: 844 })
      const list = await headings(page)
      const titles = list.filter(({ level }) => level === 1)
      if (titles.length !== 1) found.add(`${titles.length} h1: ${titles.map(({ text }) => text).join(' | ')}`)
      list.forEach(({ level, text }, i) => {
        if (i && level > list[i - 1].level + 1) found.add(`h${list[i - 1].level} "${list[i - 1].text}" is followed by h${level} "${text}"`)
      })
      // Dark once per screen, on the wide layout; a room has other panels on a phone.
      for (const theme of once || (width === 390 && !room) ? ['light'] : ['light', 'dark']) {
        await page.evaluate((t) => { document.documentElement.classList.remove('light', 'dark'); document.documentElement.classList.add(t) }, theme)
        // Only colours depend on the theme.
        const axe = new AxeBuilder({ page })
        const { violations } = await (theme === 'dark' ? axe.withRules('color-contrast') : axe).analyze()
        for (const { id, impact, nodes } of violations) {
          if (impact !== 'serious' && impact !== 'critical') continue
          for (const { html, any } of nodes) found.add(`${theme} ${id}: ${html.slice(0, 220)} ${any[0]?.message ?? ''}`)
        }
      }
    }
    expect([...found]).toEqual([])
  })
}
