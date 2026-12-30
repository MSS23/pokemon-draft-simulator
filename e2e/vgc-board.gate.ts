import { test, expect } from '@playwright/test'
import { blockRemote } from './gate-page'
import { applyAction, createSeries, currentTurn, VGC_STANDARD } from '../src/lib/picks-bans/engine'

for (const width of [390, 1024, 1280]) {
  test(`1v1 board: slots line up and no names collide at ${width}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 800 })
    await blockRemote(page, baseURL)

    // A finished Bo1 against the bot, with the longest names in the regulation.
    await page.goto('/mock-draft', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Start mock draft' }).click()
    await page.waitForFunction(() => localStorage.getItem('mock-draft:v1'), null, { timeout: 20_000 })
    const ids: string[] = await page.evaluate(() => JSON.parse(localStorage.getItem('mock-draft:v1')!).state.pool
      .sort((a: { name: string }, b: { name: string }) => b.name.length - a.name.length).map((p: { id: string }) => p.id))
    let series = createSeries({ formatId: 'vgc-reg-md', bestOf: 1, mode: 'standard', sequence: VGC_STANDARD }, [{ name: 'You' }, { name: 'Practice bot' }], 0)
    for (let turn = currentTurn(series); turn; turn = currentTurn(series)) {
      const result = applyAction(series, { type: turn.phase, seat: turn.seat, pokemonId: ids[turn.index] }, new Set(ids))
      if (!result.ok) throw new Error(result.error)
      series = result.state
    }
    await page.evaluate((state) => localStorage.setItem('vgc-draft:practice:v1', JSON.stringify(state)), series)
    await page.goto('/vgc-draft', { waitUntil: 'domcontentloaded' })

    const track = page.getByRole('region', { name: 'Turn track' })
    await expect(track.getByRole('img', { name: /^Turn/ })).toHaveCount(24)
    const slots = async (who: string) => Promise.all((await track.getByRole('img', { name: new RegExp(`^Turn \\d+: ${who} `) }).all()).map(async (slot) => (await slot.boundingBox())!))
    const [mine, theirs] = [await slots('You'), await slots('Practice bot')]
    expect(mine).toHaveLength(12)
    mine.forEach((slot, i) => {
      expect(theirs[i].x, `slot ${i + 1} is staggered`).toBeCloseTo(slot.x, 0)
      expect(slot.width, `slot ${i + 1} has its own width`).toBeCloseTo(mine[0].width, 0)
    })

    /** Where the text itself is painted, which can be wider than its element. */
    const textBoxes = (region: string, text: string) => page.getByRole('region', { name: region }).locator(text).evaluateAll((els) => els.map((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const { left, right, top, bottom } = range.getBoundingClientRect()
      return { text: el.textContent, left, right, top, bottom, cut: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1 }
    }))
    const labels = await textBoxes('Turn track', 'span:text-is("Practice bot")')
    expect(labels).toHaveLength(4)
    expect(labels.filter((label) => label.cut)).toEqual([])

    const names = await textBoxes('Game 1 result', 'li > span:last-child, p:text-is("You"), p:text-is("Practice bot")')
    expect(names).toHaveLength(14)
    expect(names.filter((name) => name.cut)).toEqual([])
    const collisions = names.flatMap((a, i) => names.slice(i + 1)
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => `${a.text} / ${b.text}`))
    expect(collisions).toEqual([])
  })
}
