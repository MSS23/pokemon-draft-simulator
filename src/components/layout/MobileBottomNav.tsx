'use client'

import { noPrefetch } from '@/components/layout/SidebarLink'
import { Suspense } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Globe, Home, Plus, Trophy, UserRound } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Home and Leagues are one page when signed in: ?view= says which is current. */
export function MobileBottomNav({ signedIn = true }: { signedIn?: boolean }) {
  return <Suspense fallback={<NavBar signedIn={signedIn} view={null} />}><NavBarByView signedIn={signedIn} /></Suspense>
}

function NavBarByView({ signedIn }: { signedIn: boolean }) {
  return <NavBar signedIn={signedIn} view={useSearchParams().get('view')} />
}

function NavBar({ signedIn, view }: { signedIn: boolean; view: string | null }) {
  const pathname = usePathname() ?? ''

  // Draft and match rooms have their own bottom bar.
  if (['/draft/', '/match/', '/spectate/'].some(p => pathname.startsWith(p))) return null

  const onLeagues = (pathname === '/dashboard' && view === 'leagues') || pathname.startsWith('/league/')
  const items = [
    { href: signedIn ? '/dashboard' : '/', label: 'Home', icon: Home, active: pathname === '/' || (pathname === '/dashboard' && !onLeagues) },
    { href: '/lobby', label: 'Browse', icon: Globe, active: pathname === '/lobby' },
    { href: '/start-league', label: 'New', icon: Plus, active: pathname === '/start-league' },
    { href: '/dashboard?view=leagues', label: 'Leagues', icon: Trophy, active: onLeagues },
    { href: signedIn ? '/profile' : '/sign-in', label: 'You', icon: UserRound, active: pathname === '/profile' || pathname === '/settings' },
  ]

  return (
    <nav
      data-mobile-bottom-bar
      data-app-nav
      aria-label="Mobile navigation"
      className="fixed bottom-0 inset-x-0 z-40 flex md:hidden items-center border-t bg-card"
    >
      {items.map(({ href, label, icon: Icon, active }) => (
        <Link
          key={label}
          href={href}
          prefetch={noPrefetch(href)}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex flex-col items-center justify-center gap-1 flex-1 min-w-0 h-full text-xs font-semibold transition-colors',
            active ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <span className={cn('flex h-7 w-12 items-center justify-center rounded-full',
            label === 'New' ? 'bg-primary text-primary-foreground' : active && 'bg-primary/10')}>
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          {label}
        </Link>
      ))}
    </nav>
  )
}
