'use client'

import { cloneElement, useEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentType, type KeyboardEvent, type ReactElement, type RefAttributes } from 'react'
import { whenIdle } from '@/lib/when-idle'

/** A menu whose own trigger is `trigger` (pass it on with `asChild`). */
export type MenuPart = ComponentType<{ trigger: ReactElement; defaultOpen: boolean }>

interface LazyMenuProps {
  load: () => Promise<MenuPart>
  popup: 'menu' | 'dialog'
  children: ReactElement<ButtonHTMLAttributes<HTMLButtonElement> & RefAttributes<HTMLButtonElement>>
}

/**
 * Only the button until its first use, which swaps in the real menu, open. The menu's code (Radix, its positioning
 * and its content) is fetched when the page is idle, so that rarely waits. If the fetch fails, the next try loads it again.
 */
export function LazyMenu({ load, popup, children }: LazyMenuProps) {
  const [Menu, setMenu] = useState<MenuPart | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const pressed = useRef<string | null>(null)
  useEffect(() => whenIdle(() => { load().catch(() => {}) }), [load])
  useEffect(() => {
    if (!Menu || !pressed.current) return
    // The real button gets the same key, so Radix knows to put the focus on the first item.
    button.current?.focus()
    button.current?.dispatchEvent(new window.KeyboardEvent('keydown', { key: pressed.current, bubbles: true, cancelable: true }))
  }, [Menu])

  const open = () => { load().then(part => setMenu(() => part)).catch(() => { pressed.current = null }) }
  if (Menu) return <Menu trigger={cloneElement(children, { ref: button })} defaultOpen={!pressed.current} />
  return cloneElement(children, {
    'aria-haspopup': popup,
    'aria-expanded': false,
    onClick: open,
    // The keys of a Radix menu button. A dialog button has none: the browser turns Enter and Space into a click.
    onKeyDown: popup === 'dialog' ? undefined : (event: KeyboardEvent) => {
      if (!['Enter', ' ', 'ArrowDown'].includes(event.key)) return
      event.preventDefault()
      pressed.current = event.key
      open()
    },
  })
}
