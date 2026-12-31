'use client'

import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { usePokemonIndexById } from '@/hooks/usePokemon'

export default function LeagueLayout({ children }: { children: React.ReactNode }) {
  // Load the types next to the league itself, so the type panels have their colours when a roster arrives.
  usePokemonIndexById()
  return <SidebarLayout>{children}</SidebarLayout>
}
