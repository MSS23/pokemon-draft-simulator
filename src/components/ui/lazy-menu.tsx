'use client'

import { cloneElement, useEffect, useState, type ButtonHTMLAttributes, type ComponentType, type ReactElement } from 'react'
import { whenIdle } from '@/lib/when-idle'

/** A menu whose own trigger is `trigger` (pass it on with `asChild`). */
export type MenuPart = ComponentType<{ trigger: ReactElement; defaultOpen: boolean }>

interface LazyMenuProps {
  load: () => Promise<MenuPart>
  popup: 'menu' | 'dialog'
  children: ReactElement<ButtonHTMLAttributes<HTMLButtonElement>>
}

/**
 * Only the button until its first click, which swaps in the real menu, open. The menu's code (Radix, its positioning
 * and its content) is fetched when the page is idle, so that click rarely waits. If the fetch fails, the next click tries again.
 */
export function LazyMenu({ load, popup, children }: LazyMenuProps) {
  const [Menu, setMenu] = useState<MenuPart | null>(null)
  useEffect(() => whenIdle(() => { load().catch(() => {}) }), [load])

  if (Menu) return <Menu trigger={children} defaultOpen />
  return cloneElement(children, {
    'aria-haspopup': popup,
    'aria-expanded': false,
    onClick: () => { load().then(part => setMenu(() => part)).catch(() => {}) },
  })
}
