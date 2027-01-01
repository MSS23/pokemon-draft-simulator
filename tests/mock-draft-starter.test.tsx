import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }))

import { MockDraft } from '@/components/mock-draft/MockDraft'
import { applyPick, currentSeat, legalPicks } from '@/lib/mock-draft/engine'
import { MOCK_DEFAULTS, toMockPool } from '@/lib/mock-draft/quick'
import { MOCK_STORAGE_KEY } from '@/lib/mock-draft/slot'
import { serverMockPool, starterMock } from '@/lib/mock-draft/starter'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'

const fetchData = vi.fn(async (url: string) => new Response(await readFile(join(process.cwd(), 'public', url), 'utf8')))
const page = (ui: ReactNode) => <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
const stored = () => JSON.parse(localStorage.getItem(MOCK_STORAGE_KEY)!)

describe('a mock started by the server', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchData)
    fetchData.mockClear()
    localStorage.clear()
    window.history.replaceState(null, '', '/mock-draft?quick=1')
  })
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

  it('has the same pool and prices as one the browser builds', async () => {
    const browser = toMockPool(await fetchPokemonForFormat(MOCK_DEFAULTS.formatId))
    expect(browser.length).toBeGreaterThan(200)
    expect(await serverMockPool()).toEqual(browser)
  })

  it('is in the HTML with the visitor on the clock, and needs no data file to play', async () => {
    const starter = (await starterMock('1'))!
    const html = renderToString(page(<MockDraft instant starter={starter} />))
    expect(html).toContain('Your pick')
    expect(html).toContain('data-mock-board')
    expect(html).not.toMatch(/<img(?![^>]*loading="lazy")/) // React preloads the others before the stylesheet
    expect(html).not.toContain('.gif') // they would hold up the scripts

    render(page(<MockDraft instant starter={starter} />))
    expect(screen.getAllByRole('button', { name: /^Draft / }).length).toBeGreaterThan(5)
    expect(screen.getByRole('img', { name: 'Dragonite' })).toHaveAttribute('src', expect.stringContaining('.gif'))
    expect(stored().state.config).toEqual(starter.state.config)
    expect(window.location.search).toBe('')
    expect(fetchData).not.toHaveBeenCalled()
  })

  it('gives way to a mock that is still running, and replaces a finished one', async () => {
    const mine = (await starterMock('3'))!
    mine.state = applyPick(mine.state, legalPicks(mine.state, 0)[0].id)
    localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(mine))
    render(page(<MockDraft instant starter={await starterMock('1')} />))
    expect(stored().state.config.userSeat).toBe(2)
    expect(stored().state.picks).toHaveLength(1)
    cleanup()

    while (currentSeat(mine.state) != null) mine.state = applyPick(mine.state, legalPicks(mine.state, currentSeat(mine.state)!)[0].id)
    localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(mine))
    window.history.replaceState(null, '', '/mock-draft?quick=1')
    render(page(<MockDraft instant starter={await starterMock('1')} />))
    await waitFor(() => expect(stored().state.picks).toEqual([]))
  })
})
