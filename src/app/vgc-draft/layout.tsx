import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { ogImageUrl, siteUrl } from '@/lib/seo/format-content'

const TITLE = '1v1 VGC Draft: Pokémon Picks and Bans with Fearless | DraftPokemon'
const DESCRIPTION =
  'Draft a 1v1 Pokémon VGC team with picks and bans. Practise against a bot or share a 6-character room code with a friend, play Bo1, Bo3 or Bo5, and try Fearless series. No account needed.'

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: `${siteUrl()}/vgc-draft` },
  robots: { index: true, follow: true },
  openGraph: { title: TITLE, description: DESCRIPTION, images: [ogImageUrl('1v1 VGC Draft')] },
}

export default function VgcDraftLayout({ children }: { children: ReactNode }) {
  return children
}
