import type { ReactNode } from 'react'
import { pageMetadata } from '@/lib/seo/format-content'

export const metadata = pageMetadata('/create-tournament', 'Create a Pokémon Tournament', 'Run a free single-elimination Pokémon tournament for 2 to 32 players with a room code and a live bracket.')

export default function CreateTournamentLayout({ children }: { children: ReactNode }) {
  return children
}
