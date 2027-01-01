import type { ReactNode } from 'react'
import { pageMetadata } from '@/lib/seo/format-content'

export const metadata = pageMetadata('/feedback', 'Feedback', 'Report a bug or suggest a feature for DraftPokemon.')

export default function FeedbackLayout({ children }: { children: ReactNode }) {
  return children
}
