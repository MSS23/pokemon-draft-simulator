'use client'

import { ReactNode } from 'react'

interface SidebarSectionProps {
  title: string
  children: ReactNode
}

export function SidebarSection({ title, children }: SidebarSectionProps) {
  return (
    <div className="py-2">
      <h3 className="px-3 mb-1.5 font-sans text-[10.5px] font-semibold text-muted-foreground uppercase tracking-[0.12em]">
        {title}
      </h3>
      <div className="space-y-0.5">
        {children}
      </div>
    </div>
  )
}
