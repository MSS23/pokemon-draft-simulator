import { expect, test } from '@playwright/test'
import { blockRemote, stubClerk } from './gate-page'
import { LEAGUE_ID, mockLeague, NEXT_MATCH } from './league-fixture'

// The Record final window must work on a phone: every Pokemon reachable, no name cut, the buttons always on screen.
for (const viewport of [{ width: 390, height: 664 }, { width: 1280, height: 800 }]) {
  test(`record final at ${viewport.width}`, async ({ page, baseURL }, info) => {
    await page.setViewportSize(viewport)
    await blockRemote(page, baseURL)
    await stubClerk(page, 'gate')
    await mockLeague(page, { signedIn: true, commissioner: true })
    await page.goto(`/league/${LEAGUE_ID}/matchup/${NEXT_MATCH}`)
    await page.getByRole('button', { name: 'Record final' }).click()
    const dialog = page.getByRole('dialog')
    for (let game = 1; game <= 2; game++) await dialog.locator('button.w-full').nth((game - 1) * 2).click()

    const next = dialog.getByRole('button', { name: 'Next: Pokemon KOs' })
    await expect(next).toBeInViewport({ ratio: 1 })
    await next.click()

    const add = dialog.getByRole('button', { name: /^Add a death for/ })
    await expect(add.first()).toBeVisible()
    await page.screenshot({ path: info.outputPath('kos.png') })
    await add.last().scrollIntoViewIfNeeded()
    await expect(add.last()).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByRole('button', { name: 'Next: Confirm' })).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath('kos-end.png') })

    const overflow = await dialog.evaluate((el) => [el, ...el.querySelectorAll('*')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && !e.classList.contains('sr-only') && getComputedStyle(e).display !== 'inline')
      .map((e) => `${e.tagName}.${e.className} ${e.scrollWidth}>${e.clientWidth} ${e.textContent?.slice(0, 40)}`))
    expect(overflow).toEqual([])
  })
}

// Report result opens on a phone with the replay field on screen, not under the banner or the Submit card.
test('report result opens on a usable field at 390', async ({ page, baseURL }, info) => {
  await page.setViewportSize({ width: 390, height: 664 })
  await blockRemote(page, baseURL)
  await stubClerk(page, 'gate')
  await mockLeague(page, { signedIn: true, commissioner: true })
  await page.goto(`/league/${LEAGUE_ID}/matchup/${NEXT_MATCH}/report`)
  const field = page.getByLabel('Showdown replay link')
  await expect(field).toBeVisible()
  await page.screenshot({ path: info.outputPath('report.png') })
  await expect(field).toBeInViewport({ ratio: 1 })
  // What a finger would hit in the middle of the field is the field.
  expect(await field.evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el })).toBe(true)
  // Once there is something to send, Submit stays on screen.
  await page.getByRole('button', { name: /Enter it by hand/ }).click()
  await page.getByRole('radiogroup', { name: 'Winner' }).getByRole('radio').first().click()
  await page.evaluate(() => window.scrollTo(0, 200))
  await expect(page.getByRole('button', { name: 'Submit result' })).toBeInViewport({ ratio: 1 })
})
