'use client'

import { useState } from 'react'
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetTitle,
} from '@/components/ui/sheet'
import type { MenuPart } from '@/components/ui/lazy-menu'
import { Sidebar } from './Sidebar'

/** The menu sheet of MobileSidebar. */
export const MobileMenuSheet: MenuPart = ({ trigger, defaultOpen }) => {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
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
