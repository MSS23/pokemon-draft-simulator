'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuth } from '@/contexts/AuthContext'
import { UserButton } from '@clerk/nextjs'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { MobileSidebar } from './MobileSidebar'
import { HelpCircle, UserRound } from 'lucide-react'
import { authUserNameSource, deriveDisplayName } from '@/lib/display-name'
import { TOUR_OPEN_EVENT } from '@/components/tour/tour-event'
import { useMeasuredHeight } from '@/hooks/useMeasuredHeight'

export function Header() {
  const { user, loading } = useAuth()
  const [mounted, setMounted] = useState(false)
  const measureRef = useMeasuredHeight('--app-header-height')

  useEffect(() => {
    setMounted(true)
  }, [])

  const initial = (
    <span aria-hidden data-header-initial className="grid h-8 w-8 place-items-center rounded-full bg-primary font-display text-sm font-bold text-primary-foreground">
      {[...deriveDisplayName(authUserNameSource(user))][0].toUpperCase()}
    </span>
  )

  return (
    <header ref={measureRef} className="[body:has([data-broadcast])_&]:hidden sticky top-0 z-50 w-full border-b bg-background">
      <div className="flex h-[55px] items-center px-3 md:px-5">
        <MobileSidebar />
        <Link href="/" className="flex items-center gap-2 md:gap-2.5 mr-auto group">
          <div className="hidden min-[355px]:block h-6 w-6 md:h-7 md:w-7 rounded-full overflow-hidden relative flex-shrink-0 shadow-sm ring-1 ring-black/5 dark:ring-white/10 transition-transform duration-200 group-hover:scale-110">
            <div className="absolute inset-0 top-0 h-1/2 bg-primary" />
            <div className="absolute inset-0 top-1/2 h-1/2 bg-white dark:bg-zinc-200" />
            <div className="absolute top-1/2 left-0 right-0 h-[2px] bg-foreground/30 -translate-y-1/2" />
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full border-[2px] border-foreground/30 bg-background" />
          </div>
          <span className="font-display font-bold text-base tracking-tight">
            <span className="text-foreground">Draft</span>
            <span className="text-gradient">Pokemon</span>
          </span>
        </Link>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="hidden md:inline-flex h-11 w-11 text-muted-foreground hover:text-foreground rounded-xl"
            aria-label="Open tour guide"
            title="Tour guide"
            onClick={() => window.dispatchEvent(new CustomEvent(TOUR_OPEN_EVENT))}
          >
            <HelpCircle className="h-4 w-4" />
          </Button>
          <ThemeToggle />

          <div suppressHydrationWarning>
            {!mounted || loading ? (
              // Not known yet, or Clerk is blocked. /profile sends signed-out visitors to sign-in.
              <Link href="/profile" prefetch={false} aria-label="Account" className="grid h-11 w-11 place-items-center rounded-full">
                <span className="grid h-8 w-8 place-items-center rounded-full border border-input bg-muted text-foreground"><UserRound aria-hidden className="h-4 w-4" /></span>
              </Link>
            ) : user ? (
              <div className="relative grid h-11 w-11 place-items-center [&>div]:flex">
                <UserButton fallback={initial} appearance={{ elements: { avatarBox: 'h-8 w-8' } }} />
                {/* Without an own photo: the initial covers Clerk's generated picture; taps go to the button under it. */}
                {!user.user_metadata.has_photo && <span className="pointer-events-none absolute inset-0 grid place-items-center">{initial}</span>}
              </div>
            ) : (
              // Plain link rather than Clerk's modal SignInButton: the modal is a
              // no-op until clerk-js hydrates and breaks in in-app webviews.
              <Button asChild variant="brand" size="sm" className="rounded-xl max-md:h-10">
                <Link href="/sign-in">Sign In</Link>
              </Button>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}
