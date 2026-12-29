import type { Metadata } from 'next'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { LeagueWizard } from '@/components/start-league/LeagueWizard'

export const metadata: Metadata = {
  title: 'Start a Pokémon draft league',
  description: 'Set up a Pokémon draft league in three steps: format, draft and invite link.',
  alternates: { canonical: '/start-league' },
}

export default function StartLeaguePage() {
  return <SidebarLayout><LeagueWizard /></SidebarLayout>
}
