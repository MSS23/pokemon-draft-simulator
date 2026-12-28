import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { HotkeyHelp } from '@/components/draft/room/HotkeyHelp'

function Room() {
  const [open, setOpen] = useState(false)
  return <><div tabIndex={-1} data-testid="pool" onKeyDown={() => setOpen(true)} /><HotkeyHelp open={open} onOpenChange={setOpen} /></>
}

it('gives focus back to the pool when the shortcut list closes', async () => {
  render(<Room />)
  const pool = screen.getByTestId('pool')
  pool.focus()
  fireEvent.keyDown(pool, { key: '?' })
  const list = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
  await waitFor(() => expect(pool).not.toHaveFocus())
  fireEvent.keyDown(list, { key: 'Escape' })
  await waitFor(() => expect(pool).toHaveFocus())
})

it('hangs right-aligned below the "?" button, not in the corner of the page', async () => {
  const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.getAttribute('aria-label') === 'Keyboard shortcuts' && this.tagName === 'BUTTON' ? new DOMRect(500, 164, 32, 32) : new DOMRect()
  })
  const size = [vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1280), vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(720)]
  render(<Room />)
  fireEvent.keyDown(screen.getByTestId('pool'), { key: '?' })
  const list = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
  // The list has no width here, so its left edge is the button's right edge; 4px is the gap.
  await waitFor(() => expect(list.parentElement!.style.transform).toBe('translate(532px, 200px)'))
  for (const spy of [rects, ...size]) spy.mockRestore()
})
