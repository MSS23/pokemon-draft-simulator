'use client'

import { ReactNode } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { Sidebar } from './Sidebar'
import { MobileBottomNav } from './MobileBottomNav'

interface SidebarLayoutProps {
  children: ReactNode
  /** Public marketing pages keep the footer's site map; app pages show only its short row. */
  marketing?: boolean
}

/** App shell: sidebar from lg, the menu sheet (Header) below it, and the bottom bar on phones. */
export function SidebarLayout({ children, marketing = false }: SidebarLayoutProps) {
  const { user } = useAuth()
  return (
    <div className="flex" data-app-shell={marketing ? undefined : ''}>
      <div className="hidden lg:block sticky top-[var(--app-header-height)] h-[calc(100dvh-var(--app-header-height))] self-start shrink-0">
        <Sidebar />
      </div>
      <div className="flex-1 flex flex-col min-w-0 min-h-[calc(100svh-var(--app-header-height))]">
        <div className="flex-1 min-w-0">{children}</div>
      </div>
      <MobileBottomNav signedIn={!!user} />
    </div>
  )
}
