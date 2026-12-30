import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'

vi.mock('@/components/layout/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))
// No Supabase env in tests: sitemap returns static pages only.
vi.mock('@supabase/supabase-js', () => ({ createClient: () => { throw new Error('unused') } }))

import FormatsIndexPage from '@/app/formats/page'
import FormatPage, { generateMetadata, generateStaticParams } from '@/app/formats/[id]/page'
import GuidePage from '@/app/guides/how-to-run-a-pokemon-draft-league/page'
import sitemap from '@/app/sitemap'
import { isFormatOffered, OFFERED_FORMATS, POKEMON_FORMATS } from '@/lib/formats'
import { FAN_DISCLAIMER, getFormatContent, minimumFillBudget, typicalSetup } from '@/lib/seo/format-content'
import { getServerFormatPool } from '@/lib/server-format-pool'

const ids = OFFERED_FORMATS.map((f) => f.id)
const hidden = POKEMON_FORMATS.map((f) => f.id).filter((id) => !isFormatOffered(id))
const params = (id: string) => ({ params: Promise.resolve({ id }) })

function ldBlocks(html: string): unknown[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]))
}

describe('/formats index', () => {
  const html = renderToStaticMarkup(<FormatsIndexPage />)
  it('links every offered format, Champions first, and no hidden one', () => {
    for (const id of ids) expect(html).toContain(`href="/formats/${id}"`)
    expect(html.indexOf('/formats/vgc-reg-md')).toBeLessThan(html.indexOf('/formats/vgc-reg-mc'))
    expect(html.indexOf('/formats/vgc-reg-mc')).toBeLessThan(html.indexOf('/formats/vgc-reg-i'))
    for (const id of hidden) expect(html).not.toContain(`/formats/${id}"`)
    expect(html).not.toMatch(/Smogon/)
    expect(html).toContain(FAN_DISCLAIMER)
  })
})

describe('/formats/[id]', () => {
  it('statically generates every format id, hidden ones included', () => {
    expect(generateStaticParams().map((p) => p.id).sort()).toEqual([...ids, ...hidden].sort())
  })

  it.each(hidden)('%s says it is unavailable, offers no draft and is not indexed', async (id) => {
    const html = renderToStaticMarkup(await FormatPage(params(id)))
    expect(html).toMatch(/<h1[^>]*>[^<]+ is unavailable</)
    expect(html).not.toContain('/create-draft')
    expect((await generateMetadata(params(id))).robots).toEqual({ index: false })
  })

  it('a suggested budget can pay for the priciest Pokemon and still fill the roster', async () => {
    for (const format of OFFERED_FORMATS) {
      const costs = (await getServerFormatPool(format.id)).entries.map((e) => e.cost).sort((a, b) => a - b)
      const { rosterSize } = typicalSetup(format, costs.length)
      const fill = costs.slice(0, rosterSize - 1).reduce((s, c) => s + c, 0)
      expect(parseInt(getFormatContent(format, costs).budget), format.id).toBeGreaterThanOrEqual(costs.at(-1)! + fill)
    }
  })

  it.each(ids)('%s renders an H1, a CTA, a pool and valid JSON-LD', async (id) => {
    const html = renderToStaticMarkup(await FormatPage(params(id)))
    expect(html).toMatch(/<h1[^>]*>[^<]+/)
    expect(html).toContain(`href="/create-draft?format=${id}"`)
    expect(html).toContain('loading="lazy"')
    expect(html).toContain(FAN_DISCLAIMER)
    const types = ldBlocks(html).flat().map((b) => (b as { '@type': string })['@type'])
    expect(types).toEqual(['FAQPage', 'BreadcrumbList'])
  })

  it.each(['vgc-reg-md', 'vgc-reg-mc', 'vgc-reg-mb', 'vgc-reg-ma'])('%s copy does not claim Megas are in the built-in list', async (id) => {
    const html = renderToStaticMarkup(await FormatPage(params(id)))
    const text = html.replace(/<[^>]+>/g, ' ')
    expect(text).not.toMatch(/Mega[^.]*(listed as separate entries|separate draftable entries|own entries)/i)
    expect(text).not.toMatch(/Megas are separate picks/i)
    expect(text).toContain('custom points pool (CSV)')
    // The rendered pool itself holds species only
    expect(text).not.toMatch(/\bMega\b(?=[^<]*<\/span>)/)
    expect(html).not.toMatch(/<span>[^<]*-Mega[^<]*<\/span>/)
  })

  it.each(ids)('%s suggests a budget that fills the stated roster', async (id) => {
    const format = POKEMON_FORMATS.find((f) => f.id === id)!
    const costs = (await getServerFormatPool(id)).entries.map((e) => e.cost)
    const { teams, rosterSize } = typicalSetup(format, costs.length)
    const content = getFormatContent(format, costs)
    const budget = Number(content.budget.match(/^(\d+) points per coach \((\d+) coaches, (\d+) Pokémon each\)$/)?.[1])
    expect(budget, content.budget).toBeGreaterThan(0)
    expect(content.budget).toContain(`${teams} coaches, ${rosterSize} Pokémon each`)
    const cheapest = [...costs].map((c) => Math.max(0, c)).sort((a, b) => a - b).slice(0, rosterSize)
    expect(cheapest.reduce((s, c) => s + c, 0)).toBeLessThanOrEqual(budget)
    expect(minimumFillBudget(costs, teams, rosterSize)).toBeLessThanOrEqual(budget)
    const html = renderToStaticMarkup(await FormatPage(params(id)))
    expect(html).toContain(`${budget} points per coach`)
  })

  it('builds unique titles and canonicals', async () => {
    const metas = await Promise.all(ids.map((id) => generateMetadata(params(id))))
    const titles = metas.map((m) => (m.title as { absolute: string }).absolute)
    expect(new Set(titles).size).toBe(ids.length)
    expect(titles[0]).toMatch(/Draft League: Point Values & Legal Pokémon \| DraftPokemon$/)
    expect(String(metas[0].alternates?.canonical)).toMatch(/\/formats\/[a-z0-9-]+$/)
  })

  it('unknown id -> notFound', async () => {
    await expect(FormatPage(params('nope'))).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(generateMetadata(params('nope'))).rejects.toThrow('NEXT_NOT_FOUND')
  })
})

describe('guide page', () => {
  const html = renderToStaticMarkup(<GuidePage />)
  it('has CTAs, disclaimer and Article JSON-LD', () => {
    expect(html).toContain('<h1')
    expect(html).toContain('href="/create-draft"')
    expect(html).toContain('href="/formats"')
    expect(html).toContain(FAN_DISCLAIMER)
    expect(ldBlocks(html).map((b) => (b as { '@type': string })['@type'])).toEqual(['Article'])
    const words = html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length
    expect(words).toBeGreaterThan(700)
  })
})

describe('sitemap', () => {
  it('includes /formats, every format page and the guide', async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    const entries = await sitemap()
    const urls = entries.map((e) => e.url)
    expect(urls.some((u) => u.endsWith('/formats'))).toBe(true)
    expect(urls.some((u) => u.endsWith('/guides/how-to-run-a-pokemon-draft-league'))).toBe(true)
    for (const id of ids) {
      const entry = entries.find((e) => e.url.endsWith(`/formats/${id}`))
      expect(entry).toMatchObject({ priority: 0.7, changeFrequency: 'weekly' })
    }
    for (const id of hidden) expect(urls.some((u) => u.endsWith(`/formats/${id}`)), id).toBe(false)
  })
})
