import { test, expect, type Page } from '@playwright/test'
import { blockRemote } from './gate-page'
import { clockIsClear, mockDraft, ROOM } from './draft-fixture'

const openRoom = async (page: Page, baseURL: string | undefined, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await blockRemote(page, baseURL)
  const room = await mockDraft(page)
  await page.goto(`/draft/${ROOM}`, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-connection="live"]')).toHaveText('Live', { timeout: 20_000 })
  return room
}

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`draft room at ${width}: the reconnect banner covers nothing, moves nothing and there is one pill`, async ({ page, baseURL }) => {
    const room = await openRoom(page, baseURL, width, height)
    const pills = page.locator('[data-connection]')
    const banner = page.locator('[data-connection-slot] [role="alert"]')
    const slot = page.locator('[data-connection-slot]')
    const below = () => slot.evaluate((el) => {
      const next = el.nextElementSibling!.getBoundingClientRect()
      return { slot: el.getBoundingClientRect().height, y: next.top }
    })
    await expect(pills).toHaveCount(1)
    const before = await below()

    await room.drop()
    await expect(banner).toContainText('Reconnecting…')
    await expect(pills).toHaveText(['Reconnecting…'])
    expect(await below()).toEqual(before)
    expect(await clockIsClear(page)).toBe(true)
    const clock = (await page.getByTestId('on-the-clock-compact').boundingBox())!
    const box = (await banner.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(clock.y + clock.height)
    expect(await banner.evaluate((el) => { const p = el.querySelector('p')!; return p.scrollWidth <= p.clientWidth })).toBe(true)

    // Scrolled, both stay under the header, the banner still below the clock.
    await page.evaluate(() => window.scrollTo({ top: 500, behavior: 'instant' }))
    await expect(banner).toBeInViewport({ ratio: 1 })
    expect(await clockIsClear(page)).toBe(true)
    expect((await banner.boundingBox())!.y).toBeGreaterThanOrEqual((await page.getByTestId('on-the-clock-compact').boundingBox())!.y + clock.height)
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))

    const retry = page.getByRole('button', { name: 'Retry now' })
    await retry.click({ trial: true })
    room.restore()
    // The room may reconnect by itself before the click lands; the button is then gone.
    await retry.click({ timeout: 3_000 }).catch(async (error) => { if (await retry.count()) throw error })
    await expect(pills).toHaveText(['Live'])
    await expect(banner).toHaveCount(0)

    await page.context().setOffline(true)
    await expect(pills).toHaveText(['Offline'])
    await expect(banner).toContainText('Picks wait for a refresh.')
    expect(await clockIsClear(page)).toBe(true)
    expect(await below()).toEqual(before)
    await page.context().setOffline(false)
    await expect(pills).toHaveText(['Live'], { timeout: 15_000 })
  })
}

for (const status of ['active', 'paused'] as const) {
  test(`auction room, ${status}: the pinned clock is the clock of the open lot`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await blockRemote(page, baseURL)
    await mockDraft(page, { status, auction: true, secondsLeft: 55, lotSeconds: 40 })
    await page.goto(`/draft/${ROOM}`, { waitUntil: 'domcontentloaded' })
    const lot = page.getByTestId('auction-clock')
    await expect(lot).toHaveText(/^0:[1-4]\d$/, { timeout: 20_000 })
    await expect.poll(async () => Math.abs(Number((await page.getByTestId('on-the-clock-compact').getByRole('timer').innerText()).replace(/\D/g, '')) - Number((await lot.innerText()).replace(/\D/g, '')))).toBeLessThanOrEqual(1)
  })
}

test('phone: one switch for the views, and 44 px to tap on a card', async ({ page, baseURL }) => {
  await openRoom(page, baseURL, 390, 844)
  const heart = page.getByRole('button', { name: /^Add .* to queue$/ }).first()
  await expect(heart).toBeVisible()
  // What a finger hits 21 px from the middle of each button, up and down.
  const hits = await heart.evaluate((el) => [el, el.closest('[role="article"]')!.querySelector('[aria-label$="as my next pick"]')!].map((button) => {
    button.scrollIntoView({ block: 'center' })
    const { left, top, width, height } = button.getBoundingClientRect()
    return [-21, 21].map((dy) => button.contains(document.elementFromPoint(left + width / 2, top + height / 2 + dy)))
  }))
  expect(hits).toEqual([[true, true], [true, true]])
  const views = page.getByRole('group', { name: 'Board view' }).filter({ visible: true })
  await page.getByRole('tab', { name: 'Board' }).click()
  await expect(views).toHaveCount(0)
  await page.getByRole('tab', { name: 'Teams' }).click()
  await expect(views.getByRole('button')).toHaveText(['Teams', 'HQ'])
  await views.getByRole('button', { name: 'HQ' }).click()
  await expect(page.getByRole('tab', { name: 'Teams' })).toHaveAttribute('aria-selected', 'true')
})
