'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SidebarLinkProps {
  href: string
  icon: LucideIcon
  label: string
  /** Overrides the path match, for links that differ only in their query. */
  active?: boolean
  className?: string
}

/**
 * Clerk-protected routes (src/middleware.ts) answer a signed-out prefetch with
 * a redirect, which the browser logs as "Failed to fetch RSC payload". Do not
 * prefetch them; undefined keeps Next's default for every other link.
 */
const PROTECTED_PREFIXES = ['/dashboard', '/settings', '/profile', '/admin', '/my-drafts']
export const noPrefetch = (href: string): false | undefined =>
  PROTECTED_PREFIXES.some(prefix => (href + '/').replace('?', '/').startsWith(prefix + '/')) ? false : undefined

export function SidebarLink({ href, icon: Icon, label, active, className }: SidebarLinkProps) {
  const pathname = usePathname() ?? ''
  const isActive = active ?? (pathname === href || pathname.startsWith(href + '/'))
  return (
    <Link
      href={href}
      prefetch={noPrefetch(href)}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex min-h-11 items-center gap-2.5 rounded-[10px] px-3 text-sm transition-colors duration-150',
        isActive
          ? 'bg-primary/10 text-primary font-semibold'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        className
      )}
    >
      <Icon aria-hidden className="h-4 w-4 shrink-0" />
      <span className="flex-1 truncate">{label}</span>
    </Link>
  )
}
