import Link from 'next/link'
import { SlotPreview } from '@/components/mock-draft/SlotPreview'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { HomeAuthRedirect } from '@/components/home/HomeClient'
import { Button } from '@/components/ui/button'

export default function Home() {
  return (
    <SidebarLayout>
      <HomeAuthRedirect />
      <div className="mx-auto w-full max-w-[1280px] px-4 pt-3 pb-4 sm:px-8 sm:py-6 lg:px-12 lg:pt-20">
        <div className="mx-auto grid max-w-xl items-center gap-3 pb-4 sm:gap-5 sm:pb-8 lg:max-w-none lg:grid-cols-[5fr_6fr] lg:gap-x-12 lg:gap-y-6 lg:pb-20">
          <div className="space-y-3 lg:row-span-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Pokémon Champions · Reg M-D</p>
            <h1 className="text-[2rem] font-bold leading-[1.08] min-[400px]:text-4xl tracking-[-0.045em] sm:text-5xl xl:text-[56px]">
              Draft your team.<br />Run the league.
            </h1>
            <p className="max-w-md text-muted-foreground sm:text-lg">
              Play a free Pokémon snake, tiered or auction draft. Take your roster from opening week to playoffs.
            </p>
          </div>
          {/* Three across on phones: a second row would push the sample season under the bottom nav at 390x844. */}
          <div className="grid grid-cols-3 gap-2 sm:flex lg:col-start-2 lg:row-start-1">
            <Button asChild variant="outline" className="h-11 px-1 text-[13px] sm:px-5 sm:text-sm"><Link href="/create-draft">Create draft</Link></Button>
            <Button asChild variant="outline" className="h-11 px-1 text-[13px] sm:px-5 sm:text-sm"><Link href="/join-draft">Join with code</Link></Button>
            <Button asChild variant="outline" className="h-11 px-1 text-[13px] sm:px-5 sm:text-sm"><Link href="/vgc-draft">1v1 VGC Draft</Link></Button>
          </div>
          <div className="min-w-0 lg:col-start-2 lg:row-start-2">
            <SlotPreview />
          </div>
        </div>
        <section aria-label="Sample league week" className="grid gap-1 border-y py-3 sm:grid-cols-3 sm:gap-4 sm:py-5">
          {[
            ['Sample season · Week 3', 'Atlas vs Ember'],
            ['Final score', '4–0 · Atlas wins'],
            ['Standings', 'Atlas moves to 3–0'],
          ].map(([label, value]) => (
            <div key={label} className="flex flex-wrap items-center justify-between gap-1 sm:block">
              <p className="text-sm text-muted-foreground">{label}</p>
              <p className="text-sm font-semibold sm:mt-1 sm:text-lg">{value}</p>
            </div>
          ))}
        </section>
        <div className="grid gap-3 py-7 sm:grid-cols-2">
          <Link className="group rounded-xl border bg-card p-5 hover:border-primary" href="/formats">
            <h2 className="font-semibold group-hover:text-primary">Browse formats →</h2>
            <p className="mt-2 text-sm text-muted-foreground">Compare legal Pokémon and point costs before you pick a ruleset.</p>
          </Link>
          <Link className="group rounded-xl border bg-card p-5 hover:border-primary" href="/guides/how-to-run-a-pokemon-draft-league">
            <h2 className="font-semibold group-hover:text-primary">Run your first draft league →</h2>
            <p className="mt-2 text-sm text-muted-foreground">Plan the draft, invite friends and manage trades, waivers and weekly results.</p>
          </Link>
        </div>
        <footer className="flex flex-wrap justify-center gap-x-6 text-sm text-muted-foreground">
          {['Feedback', 'About', 'Terms', 'Privacy'].map(label => (
            <Link key={label} href={`/${label.toLowerCase()}`} className="py-3 hover:text-foreground">{label}</Link>
          ))}
        </footer>
      </div>
    </SidebarLayout>
  )
}
