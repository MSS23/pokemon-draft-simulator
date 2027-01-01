import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { LazyMenu, type MenuPart } from '@/components/ui/lazy-menu'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { TourProvider } from '@/components/tour/TourProvider'
import { TOUR_OPEN_EVENT } from '@/components/tour/tour-event'

vi.mock('@/components/providers/ThemeProvider', () => ({ useTheme: () => ({ theme: 'dark', setTheme: vi.fn() }) }))
vi.mock('@/components/tour/TourGuide', () => ({
  GlobalTourGuide: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => isOpen ? <button onClick={onClose}>Close tour</button> : null,
}))

afterEach(() => { cleanup(); localStorage.clear() })

const Part: MenuPart = ({ trigger, defaultOpen }: { trigger: ReactElement; defaultOpen: boolean }) => <>{trigger}{defaultOpen && <p>items</p>}</>

describe('menus that load on their first click', () => {
  it('opens on that click, and a failed load leaves a button that works the next time', async () => {
    const load = vi.fn<() => Promise<MenuPart>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(Part)
    render(<LazyMenu load={load} popup="menu"><button>Open</button></LazyMenu>)
    const button = screen.getByRole('button', { name: 'Open' })
    expect(button).toHaveAttribute('aria-haspopup', 'menu')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await act(async () => { fireEvent.click(button) })
    expect(screen.queryByText('items')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText('items')).toBeInTheDocument()
  })

  it('opens the theme menu, and Escape gives focus back to its button', async () => {
    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole('button', { name: 'Toggle theme' }))
    const item = await screen.findByRole('menuitem', { name: /Dark/ })
    fireEvent.keyDown(item, { key: 'Escape' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Toggle theme' })).toHaveFocus())
  })

  it.each(['ArrowDown', 'Enter', ' '])('opens the theme menu on its first item with the key "%s"', async key => {
    render(<ThemeToggle />)
    const button = screen.getByRole('button', { name: 'Toggle theme' })
    button.focus()
    expect(fireEvent.keyDown(button, { key })).toBe(false) // or the page scrolls
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /Light/ })).toHaveFocus())
  })

  it('leaves the keys of a dialog button to the browser, which turns Enter and Space into a click', () => {
    const load = vi.fn(async () => Part)
    render(<LazyMenu load={load} popup="dialog"><button>Open</button></LazyMenu>)
    for (const key of ['ArrowDown', 'Enter', ' ']) expect(fireEvent.keyDown(screen.getByRole('button'), { key })).toBe(true)
    expect(load).not.toHaveBeenCalled()
  })
})

describe('TourProvider', () => {
  it('opens from the event, closes, and opens again', async () => {
    render(<TourProvider />)
    for (let i = 0; i < 2; i++) {
      fireEvent(window, new Event(TOUR_OPEN_EVENT))
      fireEvent.click(await screen.findByRole('button', { name: 'Close tour' }))
      expect(screen.queryByRole('button', { name: 'Close tour' })).toBeNull()
    }
  })

  it('starts by itself once after the first login, never after a finished tour', async () => {
    localStorage.setItem('tour:pendingStart', '1')
    localStorage.setItem('tour:favoritePokemon', '25')
    render(<TourProvider />)
    await screen.findByRole('button', { name: 'Close tour' })
    for (const key of ['tour:pendingStart', 'tour:favoritePokemon']) expect(localStorage.getItem(key)).toBeNull()
    cleanup()

    localStorage.setItem('tour:pendingStart', '1')
    localStorage.setItem('tour:completed', '1')
    render(<TourProvider />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Close tour' })).toBeNull()
    expect(localStorage.getItem('tour:pendingStart')).toBeNull()
  })
})
