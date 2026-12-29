import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { ShareCardCanvas } from '@/components/league/ShareCard'
import { demoHref, demoMatchupCard, demoPlayoffCard, demoStandingsCard } from '@/lib/demo-league'
import { cn } from '@/lib/utils'

const TILES = [
  { card: demoStandingsCard(), title: 'Showdown replays fill in the stats', text: 'Paste a replay link. KOs, leads and Tera go into the report, then the table.', href: demoHref('standings'), link: 'See the standings' },
  { card: demoPlayoffCard(), title: 'Battle on Switch? Bookmark the VOD', text: 'Tap in KOs beside the video and save the turns you want to see again.', href: demoHref('bracket'), link: 'See the bracket' },
  { card: demoMatchupCard(), title: 'Closed Team Sheets, already filled in', text: 'Your Pokepaste autofills your side of each game. Theirs stays hidden.', href: demoHref('prep'), link: 'See matchup prep' },
]

/** Three claims, each beside a share card the app really draws, from the demo league's season. */
export function ProofTiles() {
  return (
    <section aria-labelledby="proof-title" className="py-8 sm:py-14">
      <h2 id="proof-title" className="max-w-xl text-2xl font-bold tracking-tight sm:text-3xl">One season, from replay link to champion card</h2>
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {TILES.map(({ card, title, text, href, link }, i) => (
          <article key={title} className={cn('flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card', i === 0 && 'md:col-span-2 md:flex-row')}>
            <div className={cn('p-5 sm:p-6', i === 0 && 'md:flex md:w-[38%] md:shrink-0 md:flex-col md:justify-center')}>
              <h3 className="text-lg font-semibold leading-snug">{title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{text}</p>
              <Link href={href} className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline">{link}<ArrowRight className="h-4 w-4" aria-hidden /></Link>
            </div>
            {/* The card runs off the tile's edge; on phones it is drawn larger so its text can be read. */}
            <div className={cn('mt-auto overflow-hidden pl-5 sm:pl-6', i === 0 && 'md:mt-0 md:min-w-0 md:flex-1 md:py-6 md:pl-0')}>
              <ShareCardCanvas lazy card={card} className={cn('w-[150%] max-w-none rounded-none rounded-tl-lg border-b-0 border-r-0 sm:w-full', i === 0 && 'md:rounded-l-lg md:border-b')} />
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}
