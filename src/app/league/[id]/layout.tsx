import type { Metadata } from 'next'
import { leagueRobots } from '@/lib/seo/league-robots'
import { LeagueShell } from './LeagueShell'

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return { robots: await leagueRobots((await params).id) }
}

export default function LeagueLayout({ children }: { children: React.ReactNode }) {
  return <LeagueShell>{children}</LeagueShell>
}
