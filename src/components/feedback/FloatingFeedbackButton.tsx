'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { MessageSquare } from 'lucide-react'

/**
 * Floating feedback button — visible on all pages except /feedback itself.
 * Positioned bottom-right, above the fold, does not obstruct content.
 * Links to the existing /feedback page (Discord webhook integration).
 */
export function FloatingFeedbackButton() {
  const pathname = usePathname()

  // Hide on the feedback page itself to avoid redundancy
  if (pathname === '/feedback') return null
  // Live rooms: it sat on top of the chat Send button and the bottom tab bar.
  if (pathname?.startsWith('/draft/') || pathname?.startsWith('/spectate/')) return null

  return (
    <Link
      href="/feedback"
      className="group fixed bottom-6 right-6 z-50 hidden md:flex h-11 items-center gap-0 rounded-full border border-border bg-card/95 px-3.5 text-sm font-medium text-foreground shadow-lg backdrop-blur transition-[gap,padding,background-color,box-shadow] duration-200 hover:gap-2 hover:px-4 hover:shadow-xl focus-visible:gap-2 focus-visible:px-4 active:scale-95 print:hidden"
      data-feedback-fab
      aria-label="Send feedback"
    >
      <MessageSquare className="h-4 w-4 text-primary" aria-hidden="true" />
      {/* Icon-only until hover/focus, so the pill no longer covers page content */}
      <span className="max-w-0 overflow-hidden whitespace-nowrap transition-[max-width] duration-200 group-hover:max-w-24 group-focus-visible:max-w-24">Feedback</span>
    </Link>
  )
}
