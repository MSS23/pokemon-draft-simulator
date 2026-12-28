import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { usePoolKeyboard } from '@/hooks/useDraftHotkeys'

const onSelect = vi.fn(), onQueue = vi.fn(), onHelp = vi.fn()

function Pool({ ids = ['a', 'b', 'c'] }: { ids?: string[] }) {
  const [query, setQuery] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const at = usePoolKeyboard({ ids, containerRef: box, searchId: 'q', query, onClearQuery: () => setQuery(''), onSelect, onQueue, onHelp })
  return (
    <div>
      <input id="q" aria-label="Search" value={query} onChange={e => setQuery(e.target.value)} />
      <textarea aria-label="Chat" />
      <select aria-label="Type" />
      <div aria-label="Note" contentEditable suppressContentEditableWarning />
      <button>Other</button>
      <div role="dialog"><button>Confirm</button></div>
      <div ref={box} tabIndex={-1} data-testid="at">{at ?? 'none'}</div>
    </div>
  )
}
const press = (key: string, target: Element = document.body, extra = {}) => fireEvent.keyDown(target, { key, ...extra })
const at = () => screen.getByTestId('at').textContent
const setup = () => { vi.clearAllMocks(); render(<Pool />) }

describe('usePoolKeyboard', () => {
  it('moves the highlight, selects it and queues it', () => {
    setup()
    press('ArrowDown'); expect(at()).toBe('a')
    press('ArrowDown'); press('ArrowDown'); press('ArrowDown'); expect(at()).toBe('c')
    press('ArrowUp'); expect(at()).toBe('b')
    press('q'); expect(onQueue).toHaveBeenCalledWith('b')
    press('Enter'); expect(onSelect).toHaveBeenCalledWith('b')
  })

  it('focuses the search with / and Esc clears it, then the highlight', () => {
    setup()
    const search = screen.getByLabelText('Search')
    press('/'); expect(search).toHaveFocus()
    fireEvent.change(search, { target: { value: 'gar' } })
    press('Escape', search)
    expect(search).toHaveValue(''); expect(search).not.toHaveFocus()
    press('ArrowDown'); press('Escape'); expect(at()).toBe('none')
  })

  it('steps from the search into the results with the arrows', () => {
    setup()
    const search = screen.getByLabelText('Search')
    press('/'); fireEvent.change(search, { target: { value: 'gar' } })
    press('Enter', search); expect(onSelect).not.toHaveBeenCalled()
    press('ArrowDown', search); expect(at()).toBe('a')
    expect(screen.getByTestId('at')).toHaveFocus()
    press('/'); press('ArrowDown', search); expect(at()).toBe('b')
    press('/'); press('ArrowUp', search); expect(at()).toBe('a')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it.each(['Search', 'Chat', 'Type', 'Note'])('does nothing while typing in %s', (label) => {
    setup()
    const field = screen.getByLabelText(label)
    for (const key of [...(label === 'Search' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']), 'q', 'Enter', '?', '/']) press(key, field)
    expect(at()).toBe('none')
    expect([onSelect, onQueue, onHelp].flatMap(f => f.mock.calls)).toEqual([])
  })

  it('leaves browser shortcuts, dialogs, focused buttons and held keys alone', () => {
    setup()
    press('ArrowDown')
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) press('q', document.body, { [mod]: true })
    press('Enter', screen.getByText('Confirm'))
    press('Enter', screen.getByText('Other'))
    press('Enter', document.body, { repeat: true })
    press('q', document.body, { repeat: true })
    expect([onSelect, onQueue].flatMap(f => f.mock.calls)).toEqual([])
  })

  it('opens the help with ?, and keeps the place when the highlighted Pokemon is drafted', () => {
    vi.clearAllMocks()
    const { rerender } = render(<Pool />)
    press('?', document.body, { shiftKey: true }); expect(onHelp).toHaveBeenCalledOnce()
    press('ArrowDown'); press('ArrowDown'); expect(at()).toBe('b')
    rerender(<Pool ids={['a', 'c']} />); expect(at()).toBe('none')
    press('ArrowDown'); expect(at()).toBe('c')
  })
})
