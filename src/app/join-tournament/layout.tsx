import type { ReactNode } from 'react'
import { pageMetadata } from '@/lib/seo/format-content'

export const metadata = pageMetadata('/join-tournament', 'Join a Pokémon Tournament', 'Enter a room code to join a Pokémon knockout tournament.')

export default function JoinTournamentLayout({ children }: { children: ReactNode }) {
  return children
}
