import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { getFormatById, isFormatOffered, POKEMON_FORMATS } from '@/lib/formats'
import { getServerFormatPool } from '@/lib/server-format-pool'
import { FAN_DISCLAIMER, SITE_NAME, getFormatContent, jsonLd, ogImageUrl, siteUrl } from '@/lib/seo/format-content'
import { formatPokemonName } from '@/utils/pokemon'
import { FormatPoolSearch } from '@/components/formats/FormatPoolSearch'

export const revalidate = 86400
export const dynamicParams = false

interface Props {
  params: Promise<{ id: string }>
}

export function generateStaticParams() {
  return POKEMON_FORMATS.map((format) => ({ id: format.id }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params
  const format = getFormatById(id)
  if (!format) notFound()
  if (!isFormatOffered(id)) return { title: { absolute: `${format.name} is unavailable | ${SITE_NAME}` }, robots: { index: false } }
  const title = `${format.name} Draft League: Point Values & Legal Pokémon | ${SITE_NAME}`
  const description = `Run ${/^[AEIOU]/.test(format.name) ? 'an' : 'a'} ${format.name} draft league: every legal Pokémon with its point value, a suggested roster size and budget, and a one-click snake or auction draft.`
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: `${siteUrl()}/formats/${format.id}` },
    openGraph: { title, description, images: [ogImageUrl(`${format.shortName} Draft League`)] },
    twitter: { card: 'summary_large_image', title, description, images: [ogImageUrl(`${format.shortName} Draft League`)] },
  }
}

export default async function FormatPage({ params }: Props) {
  const { id } = await params
  const format = getFormatById(id)
  if (!format) notFound()
  if (!isFormatOffered(id)) {
    return (
      <SidebarLayout marketing>
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-4">
          <h1 className="text-3xl font-bold">{format.name} is unavailable</h1>
          <p className="text-muted-foreground leading-relaxed">
            New drafts cannot use this format right now because its point values need work. Drafts and leagues that
            already use it are not affected.
          </p>
          <Link href="/formats" className="inline-block rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
            See available formats
          </Link>
        </div>
      </SidebarLayout>
    )
  }

  const pool = await getServerFormatPool(format.id)
  const content = getFormatContent(format, pool.entries.map((e) => e.cost))

  // Group by point value, most expensive first.
  const byCost = new Map<number, Array<{ id: string; name: string }>>()
  for (const entry of pool.entries) {
    const list = byCost.get(entry.cost) ?? []
    list.push({ id: entry.id, name: formatPokemonName(entry.name) })
    byCost.set(entry.cost, list)
  }
  const tiers = [...byCost.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([cost, list]) => ({ cost, list: list.sort((a, b) => a.name.localeCompare(b.name)) }))

  const base = siteUrl()
  const ctaHref = `/create-draft?format=${encodeURIComponent(format.id)}`
  const structuredData = [
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: content.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: base },
        { '@type': 'ListItem', position: 2, name: 'Formats', item: `${base}/formats` },
        { '@type': 'ListItem', position: 3, name: format.name, item: `${base}/formats/${format.id}` },
      ],
    },
  ]

  return (
    <SidebarLayout marketing>
      <div className="page-container space-y-8">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }} />

        <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
          <Link href="/" className="hover:underline">Home</Link> /{' '}
          <Link href="/formats" className="hover:underline">Formats</Link> / <span>{format.shortName}</span>
        </nav>

        <header className="space-y-4">
          <h1 className="page-title">{format.name} draft league</h1>
          {content.paragraphs.map((p, i) => (
            <p key={i} className="text-muted-foreground leading-relaxed">{p}</p>
          ))}
        </header>

        <section aria-labelledby="setup-heading" className="rounded-lg border p-5 space-y-2">
          <h2 id="setup-heading" className="section-heading">Suggested league setup</h2>
          <dl className="grid gap-2 sm:grid-cols-3 text-sm">
            <div><dt className="text-muted-foreground">Roster size</dt><dd className="font-medium">{content.rosterSize}</dd></div>
            <div><dt className="text-muted-foreground">Budget</dt><dd className="font-medium">{content.budget}</dd></div>
            <div><dt className="text-muted-foreground">Legal Pokémon</dt><dd className="font-medium">{pool.entries.length}</dd></div>
          </dl>
          <Link
            href={ctaHref}
            className="inline-block mt-3 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90"
          >
            Start a {format.shortName} draft
          </Link>
        </section>

        <section aria-labelledby="pool-heading" className="space-y-6">
          <h2 id="pool-heading" className="section-heading">Legal Pokémon and point values</h2>
          <FormatPoolSearch tiers={tiers} />
        </section>

        <section aria-labelledby="faq-heading" className="space-y-4">
          <h2 id="faq-heading" className="section-heading">{format.shortName} draft FAQ</h2>
          {content.faq.map((item) => (
            <div key={item.q}>
              <h3 className="font-medium">{item.q}</h3>
              <p className="text-muted-foreground text-sm leading-relaxed">{item.a}</p>
            </div>
          ))}
        </section>

        <section className="rounded-lg border p-5 flex flex-wrap items-center justify-between gap-3">
          <p className="font-medium">Ready to draft {format.shortName} with your group?</p>
          <Link href={ctaHref} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
            Start a {format.shortName} draft
          </Link>
        </section>

        <p className="text-sm">
          <Link href="/formats" className="text-primary hover:underline">All formats</Link> ·{' '}
          <Link href="/guides/how-to-run-a-pokemon-draft-league" className="text-primary hover:underline">How to run a draft league</Link>
        </p>
        <p className="text-xs text-muted-foreground">{FAN_DISCLAIMER}</p>
      </div>
    </SidebarLayout>
  )
}
