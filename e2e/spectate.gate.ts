import { expect, test } from '@playwright/test'
import { mockDraft } from './draft-fixture'
import { blockRemote } from './gate-page'

const GIF = Buffer.from('R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=', 'base64')

for (const [width, height] of [[390, 844], [1280, 720]]) {
  test(`Spectate opens an old Regulation M-C draft at ${width}: no Join Draft, real prices, every sprite shows`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height })
    await blockRemote(page, baseURL)
    // No pokemon_tiers rows: a draft from before prices were saved.
    await mockDraft(page, { formatId: 'vgc-reg-mc', drafted: [{ id: '6', name: 'Charizard', cost: 25 }], turn: 2 })
    // Sprites come from here, so the check does not need the sprite hosts.
    await page.route(/\.gif$/, (route) => route.fulfill({ contentType: 'image/gif', headers: { 'cache-control': 'max-age=3600' }, body: GIF }))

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
    await expect.poll(() => pool.locator('img').evaluateAll((all) => {
      const loaded = (all as HTMLImageElement[]).filter((i) => i.complete && i.naturalWidth > 0)
      return { some: loaded.length > 0, hidden: loaded.filter((i) => getComputedStyle(i).opacity !== '1').length }
    })).toEqual({ some: true, hidden: 0 })
  })
}
