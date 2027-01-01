'use client'

import { Menu } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LazyMenu } from '@/components/ui/lazy-menu'

const loadSheet = () => import('./MobileMenuSheet').then(m => m.MobileMenuSheet)

export function MobileSidebar() {
  return (
    <LazyMenu load={loadSheet} popup="dialog">
      <Button variant="ghost" size="icon" className="lg:hidden h-11 w-11 -ml-2 mr-1" aria-label="Open menu">
        <Menu className="h-5 w-5" aria-hidden="true" />
      </Button>
    </LazyMenu>
  )
}
