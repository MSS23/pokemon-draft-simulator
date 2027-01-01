import type { ReactNode } from 'react'
import { pageMetadata } from '@/lib/seo/format-content'

export const metadata = pageMetadata('/lobby', 'Draft Lobby', 'Find a public Pokémon draft with an open seat, or watch one that has started.')

export default function LobbyLayout({ children }: { children: ReactNode }) {
  return children
}
