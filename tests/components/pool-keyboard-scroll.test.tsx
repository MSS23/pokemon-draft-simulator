/** Arrow keys after a mouse scroll in a pool long enough to be virtualized (over 100 Pokemon). */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PokemonGrid from '@/components/pokemon/PokemonGrid'
import type { Pokemon } from '@/types'

const pool = Array.from({ length: 300 }, (_, i) => ({
  id: String(i + 1), name: `Mon${i + 1}`, types: [{ name: 'fire' }], abilities: [], cost: 5, isLegal: true,
  stats: { hp: 50, attack: 50, defense: 50, specialAttack: 50, specialDefense: 50, speed: 50, total: 300 },
})) as unknown as Pokemon[]

const press = (key: string) => fireEvent.keyDown(document.body, { key })
const highlighted = () => document.querySelector<HTMLElement>('[data-pool-id][data-highlighted]')

describe('pool keyboard control after scrolling', () => {
  const inView = vi.fn()
  // happy-dom has no layout: give the scroll box its 800 px and the pool its full height.
  beforeEach(() => {
    inView.mockClear()
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(800)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800)
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(30000)
    Element.prototype.scrollIntoView = function () { inView((this as HTMLElement).dataset.poolId) }
  })
  afterEach(async () => {
    // The virtualizer reports "scrolling stopped" 150 ms after the last scroll, unmounted or not: let it fire here.
    await act(() => new Promise<void>(r => setTimeout(r, 200)))
    vi.restoreAllMocks()
  })

  it('brings the highlighted row back, follows it once, and Enter still only opens it', async () => {
    const onOpen = vi.fn(), onDraft = vi.fn(), onQueue = vi.fn()
    render(<PokemonGrid pokemon={pool} onViewDetails={onOpen} onQuickDraft={onDraft} onAddToWishlist={onQueue} onHotkeyHelp={() => {}} />)
    const box = document.querySelector<HTMLElement>('.overflow-auto')!
    const scrollTo = async (top: number) => { await act(async () => { box.scrollTop = top; fireEvent.scroll(box); await new Promise(r => setTimeout(r, 30)) }) }
    const first = document.querySelector<HTMLElement>('[data-pool-id]')!.dataset.poolId

    await scrollTo(8000)
    expect(document.querySelector(`[data-pool-id="${first}"]`)).toBeNull()

    press('ArrowDown')
    await scrollTo(box.scrollTop)
    expect(highlighted()?.dataset.poolId).toBe(first)
    expect(box.scrollTop).toBeLessThan(800)
    expect(inView).toHaveBeenLastCalledWith(first)

    press('Enter')
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: first }))
    expect(onDraft).not.toHaveBeenCalled()
    press('q')
    expect(onQueue).toHaveBeenCalledWith(expect.objectContaining({ id: first }))

    // Scrolling away and back with the mouse is not fought.
    inView.mockClear()
    await scrollTo(8000); expect(box.scrollTop).toBe(8000)
    await scrollTo(400); expect(box.scrollTop).toBe(400)
    expect(inView).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('Mon')
  })
})
