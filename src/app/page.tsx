import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { SlotPreview } from '@/components/mock-draft/SlotPreview'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { HomeAuthRedirect } from '@/components/home/HomeClient'
import { ProofTiles } from '@/components/home/ProofTiles'
import { Button } from '@/components/ui/button'
import { DEMO_PATH } from '@/lib/demo-league'

export const metadata = { alternates: { canonical: '/' } }

export default function Home() {
  return (
    <SidebarLayout marketing>
      <HomeAuthRedirect />
      <div className="mx-auto w-full max-w-[1280px] px-4 pt-3 pb-4 sm:px-8 sm:py-6 lg:px-12 lg:pt-12">
        <div className="mx-auto grid max-w-xl items-center gap-3 pb-4 sm:gap-5 sm:pb-8 lg:max-w-none lg:grid-cols-[5fr_6fr] lg:gap-x-12 lg:pb-16">
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Pokémon Champions · Reg M-D</p>
            <h1 className="text-[2rem] font-bold leading-[1.08] min-[400px]:text-4xl tracking-[-0.045em] sm:text-5xl xl:text-[56px]">
              Draft your team.<br />Run the league.
            </h1>
            <p className="max-w-md text-muted-foreground sm:text-lg">
              Free snake, tiered and auction drafts. Then standings, prep and playoffs.
            </p>
            <div className="flex flex-col gap-2 pt-2 min-[400px]:flex-row sm:gap-3">
              <Button asChild className="h-12 px-6 text-base"><Link href="/start-league">Start a league</Link></Button>
              <Button asChild variant="outline" className="h-12 px-6 text-base"><Link href="/mock-draft?quick=1">Try a mock draft now</Link></Button>
            </div>
            <div className="flex flex-wrap gap-x-4 text-sm sm:gap-x-5">
              <Link href={DEMO_PATH} className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary hover:underline max-sm:w-full">Explore a demo league<ArrowRight className="h-4 w-4" aria-hidden /></Link>
              <Link href="/join-draft" className="inline-flex min-h-11 items-center text-muted-foreground hover:text-foreground hover:underline">Join with code</Link>
              <Link href="/vgc-draft" className="inline-flex min-h-11 items-center text-muted-foreground hover:text-foreground hover:underline">1v1 VGC draft</Link>
            </div>
          </div>
          <div className="min-w-0">
            <SlotPreview />
          </div>
        </div>
        <ProofTiles />
        <div className="grid gap-3 py-7 sm:grid-cols-2">
          <Link className="group rounded-xl border bg-card p-5 hover:border-primary" href="/formats">
            <h2 className="font-semibold group-hover:text-primary">Browse formats →</h2>
            <p className="mt-2 text-sm text-muted-foreground">Compare legal Pokémon and point costs before you pick a ruleset.</p>
          </Link>
          <Link className="group rounded-xl border bg-card p-5 hover:border-primary" href="/guides/how-to-run-a-pokemon-draft-league">
            <h2 className="font-semibold group-hover:text-primary">Run your first draft league →</h2>
            <p className="mt-2 text-sm text-muted-foreground">Plan the draft, invite friends and manage trades, free agency and weekly results.</p>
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
