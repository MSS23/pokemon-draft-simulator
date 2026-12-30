import { test, expect, type Page } from '@playwright/test'
import { blockRemote } from './gate-page'
import { clockIsClear, mockDraft, ROOM } from './draft-fixture'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const open = async (page: Page, baseURL: string | undefined, options?: Parameters<typeof mockDraft>[1]) => {
  await blockRemote(page, baseURL)
  const room = await mockDraft(page, options)
  await page.goto(`/draft/${ROOM}`, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-connection="live"]')).toBeVisible({ timeout: 20_000 })
  return room
}
const bar = (page: Page) => page.getByTestId('on-the-clock-compact')
const seconds = async (page: Page) => {
  const [m, s] = (await bar(page).getByRole('timer').innerText()).trim().split(':').map(Number)
  return m * 60 + s
}
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Draft room views' }).getByRole('tab', { name, exact: true }).click()
const fakeVisualViewport = (page: Page) => page.addInitScript(() => {
  const viewport = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, scale: 1, width: 390, height: 844, pageTop: 0, pageLeft: 0 })
  Object.defineProperty(window, 'visualViewport', { value: viewport })
})

test('phone: the timer stays put on every tab, while scrolling, under dialogs and while reconnecting', async ({ page, baseURL }) => {
  const room = await open(page, baseURL, { turn: 2, timeLimit: 600 })
  const y = (await bar(page).boundingBox())!.y
  const pinned = async (what: string) => {
    expect((await bar(page).boundingBox())!.y, what).toBeCloseTo(y, 0)
    expect(await clockIsClear(page), what).toBe(true)
  }
  for (const name of ['Board', 'Teams', 'Activity', 'Pool']) {
    await tab(page, name)
    for (const top of [0, 700, 100_000]) {
      await page.evaluate((to) => window.scrollTo({ top: to, behavior: 'instant' }), top)
      await pinned(`${name} at ${top}`)
    }
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))

  // Every overlay opens below the clock and leaves it readable.
  const dialog = page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible').last()
  const overlay = async (what: string) => {
    await expect(dialog, what).toBeInViewport()
    await page.waitForTimeout(600) // slide-in
    await pinned(what)
    const clock = (await bar(page).boundingBox())!
    expect((await dialog.boundingBox())!.y, what).toBeGreaterThanOrEqual(clock.y + clock.height - 1)
    // Nor does its backdrop start under the clock.
    const backdrop = await page.locator('.fixed[class*="bg-black/"]:visible').last().boundingBox()
    expect(backdrop!.y, what).toBeGreaterThanOrEqual(clock.y + clock.height - 1)
  }
  await page.getByRole('button', { name: /^Open pick queue/ }).click()
  await overlay('queue')
  await page.getByRole('button', { name: 'Close pick queue' }).click()
  await page.getByRole('button', { name: 'Open menu' }).click()
  await overlay('menu')
  await page.keyboard.press('Escape')
  await page.locator('#tour-activity-btn').click()
  await overlay('activity')
  await page.getByRole('button', { name: 'Close activity' }).click()
  await page.locator('#tour-pokemon-grid').getByRole('article').first().click()
  await overlay('confirm pick')
  await page.keyboard.press('Escape')

  await room.drop()
  await expect(page.locator('[data-connection-slot] [role="alert"]')).toContainText('Reconnecting…')
  await pinned('reconnecting')
})

test('phone: the order reveal of a 16-team draft fits below the clock', async ({ page, baseURL }) => {
  await blockRemote(page, baseURL)
  const room = await mockDraft(page, { status: 'setup', teamCount: 16, timeLimit: 600 })
  await page.goto(`/draft/${ROOM}`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('16/16 Teams').first()).toBeVisible({ timeout: 20_000 })
  const heading = page.getByRole('heading', { name: 'Draft Order', exact: true })
  await expect(async () => {
    room.start()
    await expect(heading).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 20_000 })
  const skip = page.getByRole('button', { name: /^(Skip|Continue to draft)$/ })
  await expect(skip).toBeInViewport({ ratio: 1 })
  await expect(heading).toBeInViewport({ ratio: 1 })
  const clock = (await bar(page).boundingBox())!
  expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(clock.y + clock.height)
  // Once all 16 rows are out. Measured and clicked in one go, because the reveal closes itself 1.5 s later.
  const end = await (await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('button')].find((el) => el.textContent?.trim() === 'Continue to draft')
    const list = document.querySelector('[data-testid="draft-order-list"]')
    if (!button || !list) return null
    const box = (el: Element) => { const { top, bottom } = el.getBoundingClientRect(); return { top, bottom } }
    const at = button.getBoundingClientRect()
    const result = {
      rows: list.children.length,
      scrolls: list.scrollHeight > list.clientHeight,
      list: box(list), lastRow: box(list.lastElementChild!), button: box(button),
      heading: box([...document.querySelectorAll('h2')].find((el) => el.textContent === 'Draft Order')!),
      clock: box(document.querySelector('[data-testid="on-the-clock-compact"]')!),
      onTop: button.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)),
      height: window.innerHeight,
    }
    button.click()
    return result
  }, undefined, { timeout: 20_000 })).jsonValue()
  expect(end).toMatchObject({ rows: 16, scrolls: true, onTop: true })
  expect(end!.heading.top).toBeGreaterThanOrEqual(end!.clock.bottom)
  expect(end!.button.bottom).toBeLessThanOrEqual(end!.height)
  expect(end!.lastRow.bottom).toBeLessThanOrEqual(end!.list.bottom + 1)
  expect(end!.lastRow.top).toBeGreaterThanOrEqual(end!.list.top)
  await expect(heading).toHaveCount(0)
})

test('phone: the timer follows the visible page when the search keyboard is open', async ({ page, baseURL }) => {
  await fakeVisualViewport(page)
  const room = await open(page, baseURL)
  await page.getByRole('searchbox', { name: 'Spotlight search' }).focus()
  // iOS keeps the layout viewport and pans the visible part down to the focused field.
  await page.evaluate(() => { Object.assign(window.visualViewport!, { offsetTop: 260, height: 480 }); window.visualViewport!.dispatchEvent(new Event('scroll')) })
  await expect.poll(async () => (await bar(page).boundingBox())!.y).toBeGreaterThanOrEqual(260)
  expect((await bar(page).boundingBox())!.y).toBeLessThan(280)
  expect(await clockIsClear(page)).toBe(true)
  // The reconnect banner moves with the clock instead of hiding behind it.
  await room.drop()
  const banner = page.locator('[data-connection-slot] [role="alert"]')
  await expect(banner).toBeVisible()
  const below = async () => { const clock = (await bar(page).boundingBox())!; return (await banner.boundingBox())!.y - (clock.y + clock.height) }
  for (const top of [0, 700]) {
    await page.evaluate((to) => window.scrollTo({ top: to, behavior: 'instant' }), top)
    await expect.poll(below).toBeGreaterThanOrEqual(0)
    expect(await below()).toBeLessThan(16)
    expect(await clockIsClear(page)).toBe(true)
  }
  await page.evaluate(() => { Object.assign(window.visualViewport!, { offsetTop: 0, height: 844 }); window.visualViewport!.dispatchEvent(new Event('scroll')) })
  // Android shrinks the page instead.
  await page.setViewportSize({ width: 390, height: 450 })
  await expect(bar(page)).toBeInViewport({ ratio: 1 })
  expect(await clockIsClear(page)).toBe(true)
})

test('phone: within a second of the server with a wrong device clock, and right after sleep', async ({ page, baseURL }) => {
  const WRONG = 47_000 // this phone runs 47 s fast
  await page.clock.install({ time: Date.now() + WRONG })
  // The server's clock, moved on by however long the phone slept.
  let slept = 0
  await page.route('**/api/time', (route) => route.fulfill({ json: { serverTime: Date.now() + slept } }))
  const room = await open(page, baseURL, { timeLimit: 300 })
  const expected = () => 300 - (Date.now() + slept - Date.parse(room.draft.turn_started_at)) / 1000
  const off = async () => { const shown = await seconds(page); return Math.abs(shown - expected()) }
  await expect.poll(off).toBeLessThanOrEqual(1)
  await page.waitForTimeout(3000)
  expect(await off()).toBeLessThanOrEqual(1)

  const visibility = (state: string) => page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { value: s, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
  await visibility('hidden')
  slept = 90_000
  await page.clock.fastForward(90_000)
  await visibility('visible')
  await expect.poll(off, { timeout: 1000 }).toBeLessThanOrEqual(1)
})

test('phone: up next, on the clock, last 10 seconds, auto-pick', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const buzz: unknown[] = []
    Object.assign(window, { buzz })
    Object.defineProperty(navigator, 'vibrate', { value: (pattern: unknown) => { buzz.push(pattern); return true } })
  })
  const room = await open(page, baseURL, { turn: 5 })
  await page.route('**/api/draft/*/tick', (route) => {
    const row = room.advance()
    return route.fulfill({ json: { draftId: room.draft.id, action: 'auto_picked', pickId: row.id, teamId: row.team_id, pokemonId: row.pokemon_id, detail: row.pokemon_name } })
  })
  room.advance()
  await expect(page.getByText("You're up next", { exact: true })).toBeVisible()
  room.advance()
  await expect(bar(page)).toHaveAttribute('data-tone', 'yours')
  await expect(bar(page)).toContainText('Your pick')
  await expect(page.getByText('Your Turn!')).toBeVisible()
  await expect.poll(() => page.title()).toBe('(!) Your pick – DraftPokemon')
  expect(await page.evaluate(() => (window as unknown as { buzz: unknown[] }).buzz)).toEqual([100, [200, 100, 200]])
  room.setLeft(9)
  await expect(bar(page)).toHaveAttribute('data-tone', 'amber')
  await expect(bar(page)).toHaveAttribute('data-tone', 'red', { timeout: 6000 })
  await expect(page.getByText(/ was auto-picked for you/)).toBeVisible({ timeout: 10_000 })
  await expect(bar(page)).toHaveAttribute('data-tone', 'calm')
  await expect.poll(() => page.title()).not.toContain('Your pick')
})

test('phone: pick alerts switched off stay off, after a reload and in another open tab', async ({ page, baseURL, context }) => {
  const other = await context.newPage()
  for (const one of [page, other]) {
    await one.addInitScript(() => {
      const buzz: unknown[] = []
      Object.assign(window, { buzz })
      Object.defineProperty(navigator, 'vibrate', { value: (pattern: unknown) => { buzz.push(pattern); return true } })
    })
  }
  const room = await open(page, baseURL, { turn: 5, timeLimit: 600 })
  await open(other, baseURL, { turn: 5, timeLimit: 600 })
  const control = (one: Page) => one.getByTestId('pick-alerts').filter({ visible: true }).getByRole('switch', { name: 'Pick alerts' })
  await tab(other, 'Activity')
  await expect(control(other)).toBeChecked()
  await page.bringToFront()
  await tab(page, 'Activity')
  await control(page).click()
  await expect(control(page)).not.toBeChecked()
  await expect(control(other)).not.toBeChecked()

  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-connection="live"]')).toBeVisible({ timeout: 20_000 })
  await tab(page, 'Activity')
  await expect(control(page)).not.toBeChecked()
  // Up next, then on the clock: the bar still says so, nothing else does.
  room.advance()
  await expect(bar(page)).not.toContainText('Volt Riders')
  room.advance()
  await expect(bar(page)).toHaveAttribute('data-tone', 'yours')
  await page.waitForTimeout(500)
  await expect(page.getByText("You're up next", { exact: true })).toHaveCount(0)
  await expect(page.getByText('Your Turn!')).toHaveCount(0)
  expect(await page.title()).not.toContain('Your pick')
  expect(await page.evaluate(() => (window as unknown as { buzz: unknown[] }).buzz)).toEqual([])

  await control(page).click()
  await expect(control(other)).toBeChecked()
})

test('phone: the draft tour keeps below the clock', async ({ page, baseURL }) => {
  await fakeVisualViewport(page)
  await blockRemote(page, baseURL)
  await mockDraft(page, { timeLimit: 600 })
  // Not removeItem: init scripts have no fixed order, and mockDraft marks the tour as done.
  await page.addInitScript(() => {
    const read = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) { return key === 'draft-tour-completed' ? null : read.call(this, key) }
  })
  await page.goto(`/draft/${ROOM}`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Choose Your Guide' })).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(600)
  expect(await clockIsClear(page)).toBe(true)

  // The keyboard of the guide search hides the bottom of the page, and iOS may also pan it.
  const picker = page.getByTestId('tour-guide-picker')
  await expect(page.getByPlaceholder('Search any Pokemon...')).toBeFocused()
  for (const [offsetTop, height] of [[0, 480], [260, 480]]) {
    await page.evaluate((to) => { Object.assign(window.visualViewport!, to); window.visualViewport!.dispatchEvent(new Event('resize')) }, { offsetTop, height })
    const what = `visible ${offsetTop} to ${offsetTop + height}`
    await expect.poll(async () => { const card = (await picker.boundingBox())!; return card.y + card.height }, { message: what }).toBeLessThanOrEqual(offsetTop + height)
    const clock = (await bar(page).boundingBox())!
    expect(clock.y, what).toBeGreaterThanOrEqual(offsetTop)
    expect((await picker.boundingBox())!.y, what).toBeGreaterThanOrEqual(clock.y + clock.height)
    expect(await clockIsClear(page), what).toBe(true)
    // The list gives way, not the search or the button under it.
    await expect(page.getByRole('button', { name: 'Surprise me' })).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'lapras' }).scrollIntoViewIfNeeded()
    await expect(page.getByRole('button', { name: 'lapras' })).toBeInViewport()
  }
})
