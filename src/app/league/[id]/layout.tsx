'use client'

import { Fragment } from 'react'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { useAuth } from '@/contexts/AuthContext'
import { usePokemonIndexById } from '@/hooks/usePokemon'

export default function LeagueLayout({ children }: { children: React.ReactNode }) {
  // Load the types next to the league itself, so the type panels have their colours when a roster arrives.
  usePokemonIndexById()
  // Pages load before sign-in is known (a blocked Clerk must not hide a public league). A new viewer gets a
  // new page, so nothing the earlier load still answers can overwrite their team or commissioner tools.
  const viewer = useAuth().user?.id ?? 'visitor'
  return <SidebarLayout><Fragment key={viewer}>{children}</Fragment></SidebarLayout>
}
