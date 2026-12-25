'use client'

import { Menu } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetTitle,
} from '@/components/ui/sheet'
import { Sidebar } from './Sidebar'
import { useState } from 'react'

export function MobileSidebar() {
  const [open, setOpen] = useState(false)

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="md:hidden h-11 w-11 -ml-2 mr-1" aria-label="Open menu">
          <Menu className="h-5 w-5" aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" aria-describedby={undefined}
        className="flex flex-col w-[min(88vw,21rem)] p-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        onClick={event => {
          if (event.target instanceof Element && event.target.closest('a[href]')) setOpen(false)
        }}
      >
        <SheetTitle className="px-5 py-4 border-b text-base">Menu</SheetTitle>
        <Sidebar onClose={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  )
}
