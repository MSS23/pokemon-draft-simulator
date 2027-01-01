import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Join a Draft',
  description: 'Join a Pokemon draft with a 6-character room code. Free account, sign up in seconds and start picking.',
  alternates: { canonical: 'https://draftpokemon.com/join-draft' },
  openGraph: {
    title: 'Join a Draft — Pokemon Draft',
    description: 'Join a Pokemon draft with a room code. Free account, sign up in seconds.',
    url: 'https://draftpokemon.com/join-draft',
    images: [{ url: 'https://draftpokemon.com/og-image?title=Join%20a%20Draft&subtitle=Enter%20your%20room%20code%20to%20join', width: 1200, height: 630 }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Join a Draft — Pokemon Draft',
    description: 'Join a Pokemon draft with a room code. Free account, sign up in seconds.',
    images: ['https://draftpokemon.com/og-image?title=Join%20a%20Draft&subtitle=Enter%20your%20room%20code%20to%20join'],
  },
}

export default function JoinDraftLayout({ children }: { children: React.ReactNode }) {
  return children
}
