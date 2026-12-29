'use client'

import { useCallback, useEffect, useRef, useState, type HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

const FADE = '2rem'

/**
 * A row that scrolls sideways: each edge fades only while there is more that way, items snap to
 * whole boundaries, and the item matching `activeKey` (`data-strip-key`) is scrolled into view
 * inside the row only, never moving the page.
 */
export function ScrollStrip({ as: Tag = 'div', activeKey, className, style, children, ...props }: HTMLAttributes<HTMLElement> & {
  as?: 'div' | 'nav' | 'ul'
  activeKey?: string | null
}) {
  const ref = useRef<HTMLElement | null>(null)
  const [more, setMore] = useState({ left: false, right: false })

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 1
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setMore(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure, children])

  useEffect(() => {
    const el = ref.current
    const item = activeKey ? [...(el?.children ?? [])].find(c => (c as HTMLElement).dataset.stripKey === activeKey) as HTMLElement | undefined : undefined
    if (!el || !item) return
    el.scrollLeft = item.offsetLeft - (el.clientWidth - item.offsetWidth) / 2
    measure()
  }, [activeKey, measure])

  const mask = more.left || more.right
    ? `linear-gradient(to right, ${more.left ? `transparent, #000 ${FADE}` : '#000 0'}, ${more.right ? `#000 calc(100% - ${FADE}), transparent` : '#000 100%'})`
    : undefined

  return (
    <Tag
      {...props}
      ref={ref as never}
      data-more-left={more.left || undefined}
      data-more-right={more.right || undefined}
      onScroll={measure}
      className={cn('relative flex min-w-0 snap-x snap-proximity scroll-px-8 overflow-x-auto [scrollbar-width:none] [&>*]:snap-start', className)}
      style={{ ...style, maskImage: mask, WebkitMaskImage: mask }}
    >
      {children}
    </Tag>
  )
}
