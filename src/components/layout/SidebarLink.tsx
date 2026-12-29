'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SidebarLinkProps {
  href: string
  icon: LucideIcon
  label: string
  badge?: string | number
  /** Overrides the path match, for links that differ only in their query. */
  active?: boolean
  onClick?: (e: React.MouseEvent) => void
  isProtected?: boolean
  onProtectedClick?: (e: React.MouseEvent, href: string) => void
}

/**
 * Clerk-protected routes (src/middleware.ts) answer a signed-out prefetch with
 * a redirect, which the browser logs as "Failed to fetch RSC payload". Do not
 * prefetch them; undefined keeps Next's default for every other link.
 */
const PROTECTED_PREFIXES = ['/dashboard', '/settings', '/profile', '/admin', '/my-drafts']
export const noPrefetch = (href: string): false | undefined =>
  PROTECTED_PREFIXES.some(prefix => (href + '/').replace('?', '/').startsWith(prefix + '/')) ? false : undefined

export function SidebarLink({ href, icon: Icon, label, badge, active, onClick, isProtected, onProtectedClick }: SidebarLinkProps) {
  const pathname = usePathname()
  const isActive = active ?? (pathname === href || pathname.startsWith(href + '/'))

  const handleClick = (e: React.MouseEvent) => {
    if (isProtected && onProtectedClick) {
      onProtectedClick(e, href)
    }
    if (onClick) {
      onClick(e)
    }
  }

  return (
    <Link
      href={href}
      prefetch={noPrefetch(href)}
      onClick={handleClick}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] max-md:min-h-11 max-md:text-sm transition-colors duration-150 group',
        isActive
          ? 'bg-primary/10 text-primary font-semibold shadow-sm'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground'
      )}
    >
      <Icon className={cn(
        "h-4 w-4 shrink-0 transition-colors",
        isActive ? "text-primary" : "text-muted-foreground group-hover:text-foreground"
      )} />
      <span className="flex-1 truncate">{label}</span>
      {badge && (
        <span className={cn(
          "ml-auto text-[10px] px-2 py-0.5 rounded-full font-semibold tabular-nums",
          isActive
            ? "bg-primary/20 text-primary"
            : "bg-muted text-muted-foreground"
        )}>
          {badge}
        </span>
      )}
    </Link>
  )
}
