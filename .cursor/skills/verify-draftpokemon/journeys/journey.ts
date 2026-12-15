import { mkdirSync, writeFileSync } from 'node:fs'
import { test as base, expect, type Page } from '@playwright/test'
import { blockRemote } from '../../../../e2e/gate-page'

export { expect }
export type { Page }

/**
 * Playwright test with `proof(name)`, which saves <feature>/NN-name.png and .aria.txt.
 * Every journey also fails on an uncaught page error, or on a request that could write
 * anything (non-GET to this server); all requests go to <feature>/requests.txt.
 */
export const test = base.extend<{ proof: (name: string) => Promise<void> }>({
  proof: [
    async ({ page, baseURL }, run, info) => {
      const feature = info.titlePath[0].replace('.verify.ts', '')
      const dir = `${process.env.VERIFY_DIR}/${feature}`
      mkdirSync(dir, { recursive: true })
      const requests: string[] = []
      const pageErrors: string[] = []
      page.on('request', (r) => requests.push(`${r.method()} ${r.url()}`))
      page.on('pageerror', (e) => pageErrors.push(`${e.name}: ${e.message}`))
      await blockRemote(page, baseURL)

      let step = 0
      await run(async (name) => {
        const file = `${dir}/${String(++step).padStart(2, '0')}-${name}`
        await page.screenshot({ path: `${file}.png` })
        writeFileSync(`${file}.aria.txt`, `${page.url()}\n\n${await page.locator('body').ariaSnapshot()}\n`)
      })

      writeFileSync(`${dir}/requests.txt`, `${requests.join('\n')}\n`)
      expect(pageErrors, 'uncaught page errors').toEqual([])
      expect(requests.filter((r) => !r.startsWith('GET ') && r.includes(` ${baseURL}/`)), 'writes to this server').toEqual([])
    },
    { auto: true },
  ],
})
