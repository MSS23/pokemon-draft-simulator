'use client'

import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LazyMenu } from '@/components/ui/lazy-menu'

const loadMenu = () => import('./theme-menu').then(m => m.ThemeMenu)

export function ThemeToggle() {
  return (
    <LazyMenu load={loadMenu} popup="menu">
      <Button
        variant="outline"
        size="icon"
        className="relative h-11 w-11 rounded-xl max-md:border-transparent max-md:bg-transparent max-md:shadow-none"
      >
        <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
        <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
        <span className="sr-only">Toggle theme</span>
      </Button>
    </LazyMenu>
  )
}
