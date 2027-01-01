import { expect, test } from '@playwright/test'
import { mockDraft, ROOM } from './draft-fixture'
import { blockRemote } from './gate-page'

const GIF = Buffer.from('R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=', 'base64')

for (const [width, height] of [[390, 844], [1280, 720]]) {
  test(`Spectate opens an old Regulation M-C draft at ${width}: no Join Draft, real prices, every sprite shows`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height })
    await blockRemote(page, baseURL)
    // No pokemon_tiers rows: a draft from before prices were saved.
    await mockDraft(page, { formatId: 'vgc-reg-mc', drafted: [{ id: '6', name: 'Charizard', cost: 25 }], turn: 2 })
    // Sprites come from here, so the check does not need the sprite hosts.
    await page.route(/^https:.*\.(gif|png)$/, (route) => route.fulfill({ contentType: 'image/gif', headers: { 'cache-control': 'max-age=3600' }, body: GIF }))

    await page.goto('/watch-drafts')
    await page.getByRole('button', { name: 'Spectate' }).click()
    await expect(page).toHaveURL(/\/spectate\/gate01$/i)
    await expect(page.getByRole('heading', { name: /Spectating/ })).toBeVisible()
    await expect(page.getByRole('main').getByText('Join Draft', { exact: true })).toHaveCount(0)

    await expect(page.getByTitle('Charizard (25pts)')).toBeVisible()
    await expect(page.getByTitle(/\(0pts\)/)).toHaveCount(0)
    const pool = page.getByRole('article')
    await expect(pool.first()).toHaveAccessibleName(/, [1-9]\d* points$/)

    // Every card again with its sprite already downloaded, as on a second visit.
    const search = page.getByPlaceholder('Search Pokémon...')
    await expect(pool.first().locator('img')).toHaveCSS('opacity', '1')
    await search.fill('zzz')
    await expect(pool).toHaveCount(0)
    await search.fill('')
    await expect(pool.first()).toBeVisible()
    // The whole pool, not the first screen: lazy images load as the list scrolls past them.
    const images = pool.locator('img')
    const cards = await pool.count()
    expect(cards).toBeGreaterThan(200)
    await images.evaluateAll(async (all) => {
      for (let i = 0; i < all.length; i += 6) {
        all[i].scrollIntoView({ block: 'center' })
        await new Promise((done) => requestAnimationFrame(done))
      }
    })
    // Loaded, with a size, not hidden, and no see-through wrapper up to the page.
    await expect.poll(() => images.evaluateAll((all) => {
      const shows = (i: HTMLImageElement) => {
        const box = i.getBoundingClientRect()
        if (!i.complete || !i.naturalWidth || box.width < 1 || box.height < 1 || getComputedStyle(i).visibility !== 'visible') return false
        for (let el: Element | null = i; el; el = el.parentElement) if (!(Number(getComputedStyle(el).opacity) > 0)) return false
        return true
      }
      return { images: all.length, bad: (all as HTMLImageElement[]).filter((i) => !shows(i)).map((i) => i.alt) }
    }), { timeout: 15_000 }).toEqual({ images: cards, bad: [] })
  })
}

test('a visitor whose Clerk cookie says signed out reads the draft without waiting for Clerk', async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: '__client_uat', value: '0', url: baseURL! }])
  await blockRemote(page, baseURL)
  await mockDraft(page)
  // Clerk is blocked here: a read that waits for it goes out after 5 seconds.
  const read = page.waitForRequest((request) => request.url().includes('/rest/v1/drafts'))
  await page.goto(`/spectate/${ROOM}`, { waitUntil: 'commit' })
  await read
  expect(await page.evaluate(() => performance.now())).toBeLessThan(4500)
})
