import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { DemoLeague } from '@/components/demo/DemoLeague'
import { DEMO_LEAGUE, demoHref, demoSection } from '@/lib/demo-league'

interface Props { params: Promise<{ section?: string[] }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const section = demoSection((await params).section)
  if (!section) return {}
  const name = section.charAt(0).toUpperCase() + section.slice(1)
  return {
    title: `${name} · ${DEMO_LEAGUE.name} demo`,
    description: 'Look around a finished Pokémon draft league: standings, schedule, rosters, matchup prep, playoff bracket and draft grades.',
    alternates: { canonical: demoHref(section) },
  }
}

export default async function DemoLeaguePage({ params }: Props) {
  const section = demoSection((await params).section)
  if (!section) notFound()
  return <DemoLeague section={section} />
}
