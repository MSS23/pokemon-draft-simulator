import { test, expect } from '@playwright/test'

/**
 * Every Pokemon in the Regulation M-D mock-draft pool ends with a working image.
 * The mock pool is a paged list ("Show more"), not a virtualized grid, so the
 * spec opens every page and scrolls each row into view. No sign-in needed.
 * Last line: [pool] cards=<n> broken=<n>
 */

const EXPECTED = 254 // Champions Regulation M-D (src/data/champions-regulations.ts)

test.setTimeout(8 * 60_000)

test('every Regulation M-D pool card shows an image', async ({ page }) => {
  // Records each <img> error by card, so a failed first URL can be matched to its fallback.
  await page.addInitScript(() => {
    const w = window as unknown as { __imgErrors: Record<string, string[]> }
    w.__imgErrors = {}
    document.addEventListener('error', (e) => {
      const img = e.target as HTMLImageElement
      if (img?.tagName !== 'IMG') return
      const card = img.closest('button[aria-label^="Draft "]')?.getAttribute('aria-label')
      if (card) (w.__imgErrors[card] ??= []).push(img.currentSrc || img.src)
    }, true)
    localStorage.removeItem('mock-draft:v1')
  })
  const badResponses: string[] = []
  page.on('response', (r) => { if (r.request().resourceType() === 'image' && r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`) })

  await page.goto('/mock-draft')
  await expect(page.locator('#mock-format')).toContainText('Regulation M-D', { timeout: 30_000 })
  // Seat 1: the pool stays whole because no bot picks before the user does.
  await page.locator('#mock-seat').click()
  await page.getByRole('option', { name: 'Pick 1', exact: true }).click()
  const start = page.getByRole('button', { name: 'Start mock draft' })
  await expect(start).toBeEnabled({ timeout: 30_000 })
  await start.click()

  const cards = page.locator('button[aria-label^="Draft "]')
  await cards.first().waitFor({ state: 'visible', timeout: 30_000 })
  const more = page.getByRole('button', { name: /^Show more/ })
  while (await more.isVisible().catch(() => false)) await more.click()

  // Top to bottom, a screen at a time; after each step wait until no image on screen is still loading.
  // The poll returns the pending cards so a timeout names them.
  const pending = (onScreenOnly: boolean) => cards.evaluateAll((els, onScreen) => els.filter((el) => {
    const r = el.getBoundingClientRect()
    const img = el.querySelector('img')
    return (!onScreen || (r.bottom > 0 && r.top < innerHeight)) && (!img || !img.complete)
  }).map((el) => `${el.getAttribute('aria-label')} <- ${el.querySelector('img')?.currentSrc ?? 'no img'}`).join(' | '), onScreenOnly)
  const total = await cards.count()
  for (let i = 0; i < total; i += 8) {
    await cards.nth(i).scrollIntoViewIfNeeded()
    await expect.poll(() => pending(true), { timeout: 30_000, message: 'images on screen settle' }).toBe('')
  }
  await cards.last().scrollIntoViewIfNeeded()
  await expect.poll(() => pending(false), { timeout: 30_000, message: 'all images settle' }).toBe('')

  // The chain ends on an inline placeholder (data: URL): that is a card with no real image, so it counts as broken.
  const result = await cards.evaluateAll((els) => els.map((el) => {
    const img = el.querySelector('img')
    return { card: el.getAttribute('aria-label')!.replace(/^Draft /, ''), ok: !!img && img.complete && img.naturalWidth > 0 && !img.currentSrc.startsWith('data:'), src: img?.currentSrc ?? '' }
  }))
  const errors = await page.evaluate(() => (window as unknown as { __imgErrors: Record<string, string[]> }).__imgErrors)
  const names = new Set(result.map((r) => r.card))
  const broken = result.filter((r) => !r.ok)
  const recovered = Object.keys(errors).filter((label) => result.find((r) => `Draft ${r.card}` === label)?.ok)

  for (const b of broken) console.log(`[broken] ${b.card}: ended on ${b.src || 'no image'} after ${(errors[`Draft ${b.card}`] ?? []).length} failed URL(s)`)
  console.log(`[fallback] image responses >= 400: ${badResponses.length}; cards that failed a URL and recovered on a fallback: ${recovered.length}; not recovered: ${broken.length}`)
  for (const label of recovered) console.log(`[fallback] ${label.replace(/^Draft /, '')}: ${errors[label].join(' , ')}`)
  console.log(`[pool] cards=${names.size} broken=${broken.length}`)
  expect(names.size, 'distinct pool cards').toBe(EXPECTED)
  expect(broken.length, 'cards whose image is broken after the fallback chain').toBe(0)
})
