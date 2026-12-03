import type { Metadata } from 'next'
import Link from 'next/link'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { FAN_DISCLAIMER, SITE_NAME, getFormatContent, listedFormats, ogImageUrl, siteUrl } from '@/lib/seo/format-content'

export const revalidate = 86400

const TITLE = `Pokémon Draft League Formats: Champions, VGC & Smogon | ${SITE_NAME}`
const DESCRIPTION =
  'Every format you can run as a Pokémon draft league: Pokémon Champions M-A, M-B, M-C and M-D, VGC Regulations A to I, Smogon OU and custom pools, with point values and legal Pokémon.'

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: `${siteUrl()}/formats` },
  openGraph: { title: TITLE, description: DESCRIPTION, images: [ogImageUrl('Draft League Formats')] },
}

const GROUPS: Array<{ label: string; match: (id: string, category: string) => boolean }> = [
  { label: 'Pokémon Champions', match: (id) => id.startsWith('vgc-reg-m') },
  { label: 'VGC (Scarlet & Violet)', match: (id, c) => c === 'vgc' && !id.startsWith('vgc-reg-m') },
  { label: 'Smogon singles', match: (_id, c) => c === 'smogon' },
  { label: 'Custom', match: (_id, c) => c === 'custom' },
]

export default function FormatsIndexPage() {
  const formats = listedFormats()
  return (
    <SidebarLayout>
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-10">
        <header className="space-y-3">
          <h1 className="text-3xl font-bold">Pokémon draft league formats</h1>
          <p className="text-muted-foreground leading-relaxed">
            Pick a ruleset to see its legal Pokémon, point values and a suggested roster size and budget.
            Every format here can be started as a snake or auction draft in a couple of clicks.
          </p>
        </header>

        {GROUPS.map((group) => {
          const items = formats.filter((f) => group.match(f.id, f.category))
          if (items.length === 0) return null
          return (
            <section key={group.label} className="space-y-3">
              <h2 className="text-xl font-semibold">{group.label}</h2>
              <ul className="divide-y rounded-lg border">
                {items.map((format) => (
                  <li key={format.id} className="p-4">
                    <Link href={`/formats/${format.id}`} className="font-medium text-primary hover:underline">
                      {format.name}
                    </Link>
                    <p className="text-sm text-muted-foreground mt-1">{getFormatContent(format).tagline}</p>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}

        <p className="text-sm">
          New to running a league? Read{' '}
          <Link href="/guides/how-to-run-a-pokemon-draft-league" className="text-primary hover:underline">
            how to run a Pokémon draft league
          </Link>
          , or{' '}
          <Link href="/create-draft" className="text-primary hover:underline">
            start a draft now
          </Link>
          .
        </p>
        <p className="text-xs text-muted-foreground">{FAN_DISCLAIMER}</p>
      </main>
    </SidebarLayout>
  )
}
