import type { Metadata } from 'next'

/** One rule for every id: a match that does not exist, a private one and a public one look the same to a search engine. */
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default function MatchLayout({ children }: { children: React.ReactNode }) {
  return children
}
