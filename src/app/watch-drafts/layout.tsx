import type { ReactNode } from 'react'
import { pageMetadata } from '@/lib/seo/format-content'

export const metadata = pageMetadata('/watch-drafts', 'Watch Live Pokémon Drafts', 'Watch public Pokémon drafts live: every pick, roster and budget as it happens. No account needed.')

export default function WatchDraftsLayout({ children }: { children: ReactNode }) {
  return children
}
