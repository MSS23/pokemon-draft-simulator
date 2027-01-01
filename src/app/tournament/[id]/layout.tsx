import type { Metadata } from 'next'
import { leagueRobots } from '@/lib/seo/league-robots'

/** A tournament is a league row, so the same rule applies. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return { robots: await leagueRobots((await params).id) }
}

export default function TournamentLayout({ children }: { children: React.ReactNode }) {
  return children
}
