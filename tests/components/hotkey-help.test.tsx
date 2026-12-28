import { useState } from 'react'
import { expect, it } from 'vitest'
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
