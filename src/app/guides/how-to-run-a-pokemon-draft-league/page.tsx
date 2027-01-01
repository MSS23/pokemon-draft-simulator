import type { Metadata } from 'next'
import Link from 'next/link'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { FAN_DISCLAIMER, SITE_NAME, jsonLd, ogImageUrl, siteUrl } from '@/lib/seo/format-content'

export const revalidate = 86400

const PATH = '/guides/how-to-run-a-pokemon-draft-league'
const HEADLINE = 'How to run a Pokémon draft league'
const TITLE = `${HEADLINE}: formats, budgets and timers | ${SITE_NAME}`
const DESCRIPTION =
  'A practical guide to running a Pokémon draft league: snake vs points vs auction drafts, roster sizes, budgets, pick timers, Megas as separate picks and running the season on Discord.'
const PUBLISHED = '2026-11-30'

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: `${siteUrl()}${PATH}` },
  openGraph: { type: 'article', title: TITLE, description: DESCRIPTION, images: [ogImageUrl(HEADLINE)] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [ogImageUrl(HEADLINE)] },
}

const linkClass = 'text-primary underline'
const ctaClass = 'inline-block rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90'

export default function DraftLeagueGuidePage() {
  const base = siteUrl()
  const article = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: HEADLINE,
    description: DESCRIPTION,
    datePublished: PUBLISHED,
    dateModified: PUBLISHED,
    mainEntityOfPage: `${base}${PATH}`,
    image: ogImageUrl(HEADLINE),
    author: { '@type': 'Organization', name: SITE_NAME, url: base },
    publisher: { '@type': 'Organization', name: SITE_NAME, url: base },
  }

  return (
    <SidebarLayout marketing>
      <div className="page-reading">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(article) }} />
        <article className="space-y-6 leading-relaxed">
          <h1 className="page-title">{HEADLINE}</h1>
          <p className="text-muted-foreground">
            A draft league is a season-long competition where each coach builds a team from a shared pool. Once a
            Pokémon is drafted, nobody else can use it. That one rule turns team building into a strategy game of
            its own, and it is why draft leagues have become one of the most popular ways for friends and online
            communities to play competitive Pokémon together. This guide walks through the decisions a league
            organiser has to make before the first pick.
          </p>

          <h2 className="section-heading pt-4">1. Choose a format</h2>
          <p>
            The format decides which Pokémon are legal and what each one costs. Doubles leagues usually follow the
            current Pokémon Champions or VGC regulation, while singles leagues tend to import a custom points list.
            If your group is new, pick a format with a balanced pool, such as Champions M-D, where no single
            legendary dominates the board. You can browse every option, with point values and legal Pokémon, on
            the <Link href="/formats" className={linkClass}>formats page</Link>.
          </p>

          <h2 className="section-heading pt-4">2. Snake, points or auction?</h2>
          <p>
            There are three common ways to hand out Pokémon, and each changes the feel of the league.
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li>
              <strong>Snake draft.</strong> Coaches pick in order, and the order reverses every round, so the coach
              who picks last in round one picks first in round two. It is simple, fair and easy to run over several
              days.
            </li>
            <li>
              <strong>Points draft.</strong> Still a snake order, but every Pokémon has a price and every coach has
              a budget. You can take the strongest Pokémon in the pool, but it will cost you depth later. Most
              modern leagues use this, because it stops one coach from stacking every top threat.
            </li>
            <li>
              <strong>Auction.</strong> Coaches nominate Pokémon and bid against each other with their budget. Any
              coach can win any Pokémon, which makes auctions exciting, but they take longer and work best when
              everyone can be online at the same time.
            </li>
          </ul>

          <h2 className="section-heading pt-4">3. Set the roster size</h2>
          <p>
            Roster size controls how deep each team is and how much of the pool gets used. For doubles, eight to
            ten Pokémon per coach gives room to build different sixes for different opponents. Singles teams face
            a wider range of threats, so ten to twelve is common. Multiply your roster size by the number of
            coaches and compare it to the size of the pool: if the draft would use up nearly every legal Pokémon,
            the last rounds turn into filler, so trim the roster or pick a larger format.
          </p>

          <h2 className="section-heading pt-4">4. Pick a budget</h2>
          <p>
            In a points draft the budget is the main balancing tool. Each <Link href="/formats" className={linkClass}>format page</Link> suggests
            one worked out from that format&apos;s prices; bigger rosters need more. A tight budget forces
            coaches to choose between one star and several solid picks. A loose budget lets everyone grab a couple
            of top-tier Pokémon. Some leagues also add price caps, for example no more than two Pokémon above a
            certain cost, to keep teams from being built around three superstars.
          </p>

          <h2 className="section-heading pt-4">5. Agree on pick timers</h2>
          <p>
            Live drafts on a call can use a short timer of one or two minutes. Leagues spread across time zones
            often draft slowly over several days, with a timer of a few hours per pick and a pause overnight so
            nobody loses a turn while asleep. Decide in advance what happens when the clock runs out: the most
            common rules are an automatic pick from the coach&apos;s queue, or a skip with a make-up pick at the
            end. A clear rule avoids arguments later.
          </p>

          <h2 className="section-heading pt-4">6. Treat Megas and forms as their own picks</h2>
          <p>
            In formats with Mega Evolution, such as Pokémon Champions, list each Mega as a separate entry with its
            own price. Otherwise one coach can draft a base species cheaply and get its Mega for free. The same
            idea applies to regional and alternate forms that play very differently from the original, like a
            Hisuian form or a Rotom appliance.
          </p>

          <h2 className="section-heading pt-4">7. Run the season on Discord</h2>
          <p>
            Most leagues live on a Discord server. A simple setup has a channel for announcements, one for the
            draft, one for trades and one for match results. Post the draft link in the draft channel so coaches
            can join from their phone, and pin the schedule so everyone knows who they play each week. After the
            draft, set a weekly deadline for matches, record results as they come in, and keep a running table of
            wins, losses and Pokémon knocked out. A short playoff at the end gives every coach something to play
            for, even after a slow start.
          </p>

          <h2 className="section-heading pt-4">Start your league</h2>
          <p>
            DraftPokemon handles the draft order, budgets, timers, night pauses and auto-picks, then carries the
            teams straight into standings, schedules and trades. Pick a format, invite your coaches and you can be
            drafting in a few minutes.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link href="/create-draft" className={ctaClass}>Create a draft</Link>
            <Link href="/formats" className="inline-block rounded-md border px-4 py-2 text-sm font-semibold hover:bg-muted">
              Browse formats
            </Link>
          </div>
        </article>
        <p className="text-xs text-muted-foreground mt-10">{FAN_DISCLAIMER}</p>
      </div>
    </SidebarLayout>
  )
}
