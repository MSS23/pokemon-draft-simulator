'use client'

import { noPrefetch } from '@/components/layout/SidebarLink'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { LayoutDashboard, Plus, History, Globe, UserPlus } from 'lucide-react'
import { cn } from '@/lib/utils'

const navItems = [
  { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
  { href: '/lobby', label: 'Browse', icon: Globe },
  { href: '/create-draft', label: 'New', icon: Plus, isAction: true },
  { href: '/join-draft', label: 'Join', icon: UserPlus },
  { href: '/history', label: 'History', icon: History },
] as const

export function MobileBottomNav({ signedIn = true }: { signedIn?: boolean }) {
  const pathname = usePathname()

  // Hide on pages where bottom nav would interfere with the experience
  const hideOnPaths = ['/draft/', '/match/', '/spectate/', '/league/']
  if (hideOnPaths.some((p) => pathname.startsWith(p))) {
    return null
  }

  return (
    <nav
      data-mobile-bottom-bar
      role="navigation"
      aria-label="Mobile navigation"
      className="fixed bottom-0 inset-x-0 z-40 flex md:hidden items-center border-t bg-card"
    >
      {navItems.map(({ href: path, label, icon: Icon, ...rest }) => {
        const href = path === '/dashboard' && !signedIn ? '/' : path
        const isAction = 'isAction' in rest && rest.isAction
        const isActive =
          pathname === href ||
          (href === '/dashboard' && pathname === '/') ||
          (href === '/history' && pathname.startsWith('/history'))

        return (
          <Link
            key={label}
            href={href}
            prefetch={noPrefetch(href)}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'relative flex flex-col items-center justify-center gap-1 flex-1 h-full text-[11px] font-semibold transition-colors',
              isActive
                ? 'text-primary'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {isAction ? (
              <span className="flex justify-center items-center rounded-xl bg-primary text-primary-foreground w-10 h-7">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
            ) : <Icon className="h-5 w-5" aria-hidden="true" />}
            <span>{label}</span>
            {isActive && (
              <div className="absolute top-0 w-8 h-[2px] rounded-full bg-primary" />
            )}
          </Link>
        )
      })}
    </nav>
  )
}
