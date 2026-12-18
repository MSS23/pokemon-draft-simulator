'use client'

import { ReactNode } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { Sidebar } from './Sidebar'
import { MobileBottomNav } from './MobileBottomNav'

interface SidebarLayoutProps {
  children: ReactNode
}

export function SidebarLayout({ children }: SidebarLayoutProps) {
  const { user } = useAuth()
  return (
    <div className="flex">
      {/* Desktop Sidebar */}
      <div className="hidden md:block sticky top-[var(--app-header-height)] h-[calc(100dvh-var(--app-header-height))] self-start shrink-0">
        <Sidebar />
      </div>

      {/* Content */}
      <div className="flex-1 flex flex-col min-w-0 min-h-[calc(100svh-var(--app-header-height))]">
        <div className="flex-1 min-w-0">{children}</div>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <MobileBottomNav signedIn={!!user} />
    </div>
  )
}
