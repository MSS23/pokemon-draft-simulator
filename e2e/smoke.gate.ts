import { test, expect } from '@playwright/test'
import { blockRemote } from './gate-page'
import { LEAGUE_ID, mockLeague } from './league-fixture'

// Screens that render signed out and without a database.
const SCREENS = [
  { name: 'home', path: '/', heading: /draft your team\.\s*run the league/i },
  { name: 'formats', path: '/formats', heading: /draft league formats/i },
  { name: 'format-reg-md', path: '/formats/vgc-reg-md', heading: /draft league$/i },
  { name: 'guide', path: '/guides/how-to-run-a-pokemon-draft-league', heading: /draft league/i },
  { name: 'mock-draft', path: '/mock-draft', heading: /mock draft/i },
  { name: 'mock-draft-quick', path: '/mock-draft?quick=1', heading: /mock draft/i },
  { name: 'start-league', path: '/start-league', heading: /start a league/i },
  ...['', '/schedule', '/teams', '/prep', '/bracket', '/recap'].map((section) => (
    { name: `demo${section.replace('/', '-')}`, path: `/demo/pallet-town${section}`, heading: /pallet town league/i }
  )),
]

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]

for (const { name, path, heading } of SCREENS) {
  for (const viewport of VIEWPORTS) {
    test(`${name} at ${viewport.width}`, async ({ page, baseURL }) => {
      await page.setViewportSize(viewport)

      await blockRemote(page, baseURL)

      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(`${error.name}: ${error.message}`))

      const response = await page.goto(path, { waitUntil: 'domcontentloaded' })
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()

      // Let the page hydrate, then scroll through it so sections that fade in on scroll show up.
      await page.waitForTimeout(1000)
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight / 2) {
          window.scrollTo(0, y)
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        window.scrollTo(0, 0)
      })
      await page.waitForTimeout(1000)
      await page.screenshot({
        path: `${process.env.GATE_ARTIFACTS}/screenshots/${name}-${viewport.width}.png`,
        fullPage: true,
      })

      await expect(page.getByText(/something went wrong|application error/i)).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      expect(pageErrors).toEqual([])
    })
  }
}

test('the header menus load on demand, open on the first tap and can be left again', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await blockRemote(page, baseURL)
  await page.goto('/about', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Toggle theme' }).click()
  await page.getByRole('menuitem', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByRole('button', { name: 'Open menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(page.getByRole('button', { name: 'Open menu' })).toBeFocused()
})

for (const width of [320, 390, 1280]) {
  test(`choosing a Pokemon in the mock draft does not move the list at ${width}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 })
    await blockRemote(page, baseURL)
    await page.goto('/mock-draft?quick=1', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => localStorage.getItem('mock-draft:v1'), null, { timeout: 20_000 })
    const row = page.getByRole('button', { name: /^Draft / }).first()
    const before = (await row.boundingBox())!.y
    await row.click()
    const box = page.getByRole('group', { name: 'Confirm pick' })
    await expect(box).toBeVisible()
    expect((await row.boundingBox())!.y).toBeCloseTo(before, 0)
    const views = page.getByRole('group', { name: 'Mock draft views' })
    const edge = (await box.boundingBox())!
    if (await views.isVisible()) expect(edge.y + edge.height).toBeLessThanOrEqual((await views.boundingBox())!.y)
    await page.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/mock-confirm-${width}.png` })
  })
}

test('the first wizard step keeps its button clear of the phone nav, signed out', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await blockRemote(page, baseURL)
  await page.goto('/start-league', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Set up now, sign in at the end.')).toBeVisible()
  const bar = page.locator('[data-mobile-bottom-bar]')
  await expect(bar).toHaveCount(1) // While the page hydrates, the bar and its fallback are both there.
  const next = await page.getByRole('button', { name: 'Next: Draft' }).boundingBox()
  const nav = await bar.boundingBox()
  expect(nav!.y - (next!.y + next!.height)).toBeGreaterThanOrEqual(8)
})

test('the last demo tab in view is not under the chevron', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await blockRemote(page, baseURL)
  await page.goto('/demo/pallet-town/teams', { waitUntil: 'domcontentloaded' })
  const more = page.getByTestId('more-tabs')
  await expect(more).toBeVisible()
  const solid = (await more.locator('[data-solid]').boundingBox())!
  expect(solid.width).toBeGreaterThanOrEqual(32)

  // Swipe the row a little at a time: the strip must look the same whatever label is behind it.
  const row = page.getByRole('navigation', { name: 'Demo league' })
  await row.evaluate((el) => { el.style.scrollSnapType = 'none' })
  const end = await row.evaluate((el) => el.scrollWidth - el.clientWidth)
  let clean: Buffer | undefined
  for (let left = 0; left < end - 2; left += 8) {
    await row.evaluate((el, x) => { el.scrollLeft = x }, left)
    const pixels = await page.screenshot({ clip: solid, animations: 'disabled' })
    clean ??= pixels
    expect(pixels.equals(clean), `a label shows under the chevron at ${left}px`).toBe(true)
  }
  await row.evaluate((el) => { el.scrollLeft = el.scrollWidth })
  await expect(more).toBeHidden()
})

test('the active demo tab is never under the chevron', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await blockRemote(page, baseURL)
  for (const section of ['', '/schedule', '/teams', '/prep', '/bracket', '/recap']) {
    await page.goto(`/demo/pallet-town${section}`, { waitUntil: 'domcontentloaded' })
    const row = page.getByRole('navigation', { name: 'Demo league' })
    await expect(row.and(page.locator('[data-more-left], [data-more-right]'))).toBeVisible() // Hydrated and scrolled to the active tab.
    const tab = (await row.locator('[aria-current="page"]').boundingBox())!
    const more = page.getByTestId('more-tabs')
    const edge = await more.isVisible() ? (await more.boundingBox())!.x : 390
    expect(tab.x + tab.width, section).toBeLessThanOrEqual(edge)
  }
})

for (const colorScheme of ['dark', 'light'] as const) {
  test(`League Trades: nothing shows through the sticky league bar at 1280, ${colorScheme}`, async ({ page, baseURL }) => {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width: 1280, height: 720 })
    await blockRemote(page, baseURL)
    await mockLeague(page)
    await page.goto(`/league/${LEAGUE_ID}/trades`, { waitUntil: 'domcontentloaded' })
    // The app waits up to 5 s for Clerk, which is blocked here, before its first database read.
    await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(3, { timeout: 15_000 })
    await page.mouse.move(5, 5) // off the tabs: hover changes their colour

    const bar = page.locator('[data-league-nav]')
    const scrollTo = (top: number) => page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top)
    const strip = (y: number, height: number, x: number, width: number) => page.screenshot({ clip: { x, y, width, height }, animations: 'disabled' })

    let clean: Buffer | undefined
    // Sub-tabs, tags, cards and Accept buttons each pass behind the bar somewhere in this range.
    for (let top = 100; top <= 500; top += 25) {
      await scrollTo(top)
      const look = await bar.evaluate((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect()
        const rgba = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)!.map(Number)
        const covered = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].flatMap((x) => [0.1, 0.5, 0.9].map((y) => (
          el.contains(document.elementFromPoint(left + (right - left) * x, top + (bottom - top) * y))
        )))
        let opacity = 1
        for (let e: Element | null = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity)
        return { alpha: rgba[3] ?? 1, opacity, covered: covered.every(Boolean), left, width: right - left, top, bottom, header: document.querySelector('header')!.getBoundingClientRect().bottom, scrolled: window.scrollY }
      })
      expect(look).toMatchObject({ alpha: 1, opacity: 1, covered: true, scrolled: top })
      expect(Math.abs(look.top - look.header)).toBeLessThan(1) // stuck under the app header, no gap

      const pixels = await strip(look.top, look.bottom - look.top, look.left, look.width)
      clean ??= pixels
      expect(pixels.equals(clean), `the bar looks different at scroll ${top}`).toBe(true)
    }

    // The bar needs a visible bottom edge. Without it, rows half hidden by the fade look like they are behind the tabs.
    const { y, height } = (await bar.boundingBox())!
    const row = (await strip(y + height - 1, 1, 1000, 100)).toString('base64')
    const { painted, border } = await bar.evaluate(async (el, png) => {
      const image = new Image()
      image.src = `data:image/png;base64,${png}`
      await image.decode()
      const context = document.createElement('canvas').getContext('2d')!
      context.drawImage(image, 0, 0)
      return {
        painted: [...context.getImageData(50, 0, 1, 1).data.slice(0, 3)],
        border: getComputedStyle(el).borderBottomColor.match(/[\d.]+/g)!.slice(0, 3).map(Number),
      }
    }, row)
    expect(painted, 'the bottom border of the bar is covered').toEqual(border)
  })
}
