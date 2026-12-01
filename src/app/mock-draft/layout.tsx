import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { ogImageUrl, siteUrl } from '@/lib/seo/format-content'

const TITLE = 'Pokémon Draft Mock Draft vs Bots | DraftPokemon'
const DESCRIPTION =
  'Practise a Pokémon draft against bots in a few minutes. Pick a format, draft a full team in a snake draft, then copy it to Showdown or run the same draft with friends. No account needed.'

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: `${siteUrl()}/mock-draft` },
  robots: { index: true, follow: true },
  openGraph: { title: TITLE, description: DESCRIPTION, images: [ogImageUrl('Mock Draft vs Bots')] },
}

export default function MockDraftLayout({ children }: { children: ReactNode }) {
  return children
}
