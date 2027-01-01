import type { Metadata } from 'next'

/**
 * The same for every id, looked up nowhere: a hidden player, an unknown id and a public player must not
 * differ here, and a profile made private later must not stay in a search index.
 */
export const metadata: Metadata = {
  title: 'Player profile',
  description: 'A player on DraftPokemon.',
  robots: { index: false, follow: false },
}

export default function PlayerLayout({ children }: { children: React.ReactNode }) {
  return children
}
