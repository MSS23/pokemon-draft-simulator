import { Plus, Shield, Trophy, UserCheck, Heart, Sparkles, Swords, Zap } from 'lucide-react'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { HomeAuthRedirect, HomeCtas, HomeSignInLink, Reveal } from '@/components/home/HomeClient'

// Server component: headline and marketing copy ship in the initial HTML and
// never wait for Clerk. Auth-dependent bits live in HomeClient.

// Hero entrance is CSS-only (tailwindcss-animate), so it runs without JS.
const heroIn = 'animate-in fade-in slide-in-from-bottom-5 duration-700 fill-mode-both motion-reduce:animate-none'

const TRUST_PROPS = [
  {
    icon: UserCheck,
    title: 'Sign up in seconds',
    desc: 'A free account gets you drafting fast. Anyone can spectate a draft without one.',
  },
  {
    icon: Shield,
    title: 'Every format, your rules',
    desc: 'VGC, Smogon, and community-driven formats with automatic ban lists and cost calculation.',
  },
  {
    icon: Heart,
    title: 'Completely free',
    desc: 'No paywalls, no premium tiers. Every feature champions use is available to everyone.',
  },
]

const STEPS = [
  { num: '01', title: 'Pick your format', desc: 'Pokémon Champions M-D, past VGC regulations, Smogon tiers, or fully custom — choose a template or build your own ruleset with custom bans and costs.' },
  { num: '02', title: 'Share the room code', desc: 'Send a 6-character code to your group. Friends sign up free in seconds and join.' },
  { num: '03', title: 'Draft in real-time', desc: 'Snake or auction with turn timer, wishlist queue, and auto-pick. Budget tracking keeps it competitive.' },
]

const FEATURES = [
  {
    icon: Zap,
    title: 'Real-time drafting',
    desc: 'Every pick syncs instantly. No refreshing, no lag — WebSocket-powered so your 8-player VGC draft runs smooth.',
    accent: 'from-amber-500 to-orange-600',
  },
  {
    icon: Trophy,
    title: 'Community-driven formats',
    desc: 'Pokémon Champions M-D, VGC Regulations A–I, Smogon OU, and custom rulesets. Auto-enforced ban lists and cost tiers so nobody sneaks in a restricted legendary.',
    accent: 'from-violet-500 to-purple-600',
  },
  {
    icon: Shield,
    title: 'Full league system',
    desc: 'Standings, round-robin fixtures, trades with commissioner approval, and playoff brackets. Everything a competitive draft league needs.',
    accent: 'from-emerald-500 to-teal-600',
  },
]

export default function Home() {
  return (
    <SidebarLayout>
      <HomeAuthRedirect />
      {/* Hero — Championship Arena */}
      <div className="relative overflow-hidden hero-dark min-h-[90vh] flex items-center">
        {/* Grid pattern */}
        <div className="absolute inset-0 hero-lines" />

        {/* Ambient glows */}
        <div className="absolute top-1/4 left-1/3 -translate-x-1/2 w-[50rem] h-[35rem] bg-primary/[0.06] rounded-full blur-[150px]" />
        <div className="absolute bottom-1/4 right-1/4 w-[30rem] h-[30rem] bg-blue-500/[0.04] rounded-full blur-[120px]" />

        {/* Diagonal accent lines */}
        <div className="absolute top-0 right-0 w-[1px] h-[60%] bg-gradient-to-b from-primary/20 via-primary/5 to-transparent transform rotate-12 translate-x-[20vw]" />
        <div className="absolute top-[10%] right-0 w-[1px] h-[50%] bg-gradient-to-b from-blue-500/15 via-blue-500/5 to-transparent transform rotate-12 translate-x-[25vw]" />

        {/* Pokeball — large, subtle, positioned right */}
        <div className="absolute right-[5%] top-1/2 -translate-y-1/2 w-[36rem] h-[36rem] opacity-[0.025]">
          <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="50" cy="50" r="48" stroke="white" strokeWidth="0.6" />
            <line x1="2" y1="50" x2="98" y2="50" stroke="white" strokeWidth="0.6" />
            <circle cx="50" cy="50" r="12" stroke="white" strokeWidth="0.6" />
            <circle cx="50" cy="50" r="6" fill="white" fillOpacity="0.2" />
          </svg>
        </div>

        {/* Scan lines */}
        <div className="absolute inset-0 scan-lines opacity-50" />

        {/* Content */}
        <div className="relative z-10 w-full max-w-3xl mx-auto px-6 py-28">
          <div className="space-y-8">
            {/* Tag */}
            <div className={`flex items-center gap-3 ${heroIn}`}>
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-foreground/[0.06] border border-foreground/[0.08] backdrop-blur-sm">
                <Sparkles className="h-3 w-3 text-primary" />
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Built for VGC &amp; Draft League Communities
                </span>
              </div>
            </div>

            {/* Headline: slide only, never hidden by opacity */}
            <h1
              className="animate-in slide-in-from-bottom-5 duration-700 fill-mode-both motion-reduce:animate-none delay-100 text-4xl sm:text-6xl lg:text-7xl font-bold text-foreground leading-[1.05] tracking-tight"
            >
              Draft leagues for
              <br />
              <span className="bg-gradient-to-r from-primary to-[hsl(var(--brand-to))] bg-clip-text text-transparent">competitive Pokemon</span>.
            </h1>

            {/* Subtitle */}
            <p
              className={`${heroIn} delay-200 text-muted-foreground text-base sm:text-lg max-w-md leading-relaxed`}
            >
              The free platform your VGC community actually needs. Run snake drafts, auctions,
              and full league seasons — no spreadsheets, no paywalls.
            </p>

            {/* CTAs */}
            <div className={`${heroIn} delay-300 flex flex-col sm:flex-row items-start gap-3 pt-2`}>
              <HomeCtas variant="hero" />
            </div>

            {/* Sign in link */}
            <div className={`${heroIn} delay-500`}>
              <HomeSignInLink />
            </div>
          </div>
        </div>

        {/* Bottom gradient fade */}
        <div className="absolute bottom-0 left-0 right-0 h-40 bg-gradient-to-t from-background to-transparent" />
      </div>

      {/* How It Works — quick 3-step overview */}
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-16 pb-8">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
          {[
            {
              icon: Plus,
              title: 'Create a Draft',
              desc: 'Pick Champions M-D, a past VGC regulation, Smogon, or a custom format. Set budget, team count, and share a 6-character room code.',
              accent: 'from-primary to-[hsl(var(--brand-to))]',
            },
            {
              icon: Swords,
              title: 'Draft Your Squad',
              desc: 'Take turns picking Pokemon in real-time. Snake or auction — with wishlist, auto-pick, and budget tracking built in.',
              accent: 'from-violet-500 to-purple-600',
            },
            {
              icon: Trophy,
              title: 'Run Your League',
              desc: 'Full season with standings, matchups, trades, and playoff brackets. Track KOs per game and crown a champion.',
              accent: 'from-amber-500 to-orange-600',
            },
          ].map((item, i) => (
            <div
              key={item.title}
              className="relative p-5 rounded-2xl border border-border/60 bg-card hover:shadow-md hover:border-border transition-all duration-200 group"
            >
              <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${item.accent} flex items-center justify-center shadow-sm mb-3`}>
                <item.icon className="h-4.5 w-4.5 text-white" />
              </div>
              <div className="absolute top-3 right-4 text-3xl font-black text-foreground/[0.04] select-none">
                {String(i + 1).padStart(2, '0')}
              </div>
              <h3 className="font-bold text-sm mb-1.5">{item.title}</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Features Section */}
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-24 space-y-28">
        {/* Why Poke Draft */}
        <div>
          <Reveal from={{ opacity: 0, y: 8 }} duration={0.4} className="mb-8">
            <p className="text-[11px] font-bold text-primary uppercase tracking-widest mb-2">
              Built for competitive Pokemon
            </p>
            <h2 className="text-2xl font-bold tracking-tight">
              Everything you need to run your draft
            </h2>
          </Reveal>

          <div className="space-y-3">
            {FEATURES.map((feat, i) => (
              <Reveal
                key={feat.title}
                from={{ opacity: 0, x: -16 }}
                delay={i * 0.12}
                hoverLift
                className="flex gap-4 p-5 rounded-2xl border border-border/60 bg-card hover:shadow-lg hover:border-border transition-all duration-200 cursor-default"
              >
                <div className="mt-0.5 shrink-0">
                  <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${feat.accent} flex items-center justify-center shadow-sm`}>
                    <feat.icon className="h-4.5 w-4.5 text-white" />
                  </div>
                </div>
                <div>
                  <h3 className="font-bold text-sm mb-1">{feat.title}</h3>
                  <p className="text-xs text-muted-foreground leading-relaxed">{feat.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>

        {/* Trusted by trainers */}
        <div>
          <Reveal from={{ opacity: 0, y: 8 }} duration={0.4} className="mb-8">
            <p className="text-[11px] font-bold text-primary uppercase tracking-widest mb-2">
              Trusted by champions
            </p>
            <h2 className="text-2xl font-bold tracking-tight">
              Built by the community, for the community
            </h2>
          </Reveal>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {TRUST_PROPS.map((item, i) => (
              <Reveal
                key={item.title}
                delay={i * 0.1}
                className="p-5 rounded-2xl border border-border/60 bg-card hover:shadow-md hover:border-border transition-all duration-200 group"
              >
                <div className="w-10 h-10 rounded-xl bg-primary/8 dark:bg-primary/10 flex items-center justify-center mb-3 group-hover:bg-primary/15 transition-colors duration-200">
                  <item.icon className="h-4.5 w-4.5 text-primary" />
                </div>
                <h3 className="font-bold text-sm mb-1.5">{item.title}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">{item.desc}</p>
              </Reveal>
            ))}
          </div>
        </div>

        {/* How it works */}
        <div>
          <Reveal from={{ opacity: 0, y: 8 }} duration={0.4} className="mb-8">
            <p className="text-[11px] font-bold text-primary uppercase tracking-widest mb-2">
              How it works
            </p>
            <h2 className="text-2xl font-bold tracking-tight">
              Start drafting in 30 seconds
            </h2>
          </Reveal>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            {STEPS.map((step, i) => (
              <Reveal
                key={step.num}
                delay={i * 0.12}
                className="relative p-5 rounded-2xl border border-border/60 bg-card group hover:shadow-md hover:border-border transition-all duration-200"
              >
                {/* Step number — large, faded */}
                <span className="absolute top-3 right-4 text-4xl font-black text-foreground/[0.04] select-none">
                  {step.num}
                </span>
                <div className="relative">
                  <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary to-[hsl(var(--brand-to))] text-white flex items-center justify-center text-xs font-bold shadow-sm mb-3">
                    {step.num}
                  </div>
                  <h3 className="font-bold text-sm mb-1.5">{step.title}</h3>
                  <p className="text-xs text-muted-foreground leading-relaxed">{step.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </div>

      {/* Final CTA — refined */}
      <div className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-primary/[0.02] to-transparent" />
        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 pb-24 pt-8 text-center space-y-5">
          <p className="text-[11px] font-bold text-primary uppercase tracking-widest">
            Ready to compete?
          </p>
          <h2 className="text-3xl font-bold tracking-tight">Your next draft league starts here</h2>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            Create your first draft in under a minute. Free account, sign up in seconds, any format your community plays.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-3">
            <HomeCtas variant="final" />
          </div>
          <div className="flex justify-center gap-5 pt-5 text-xs">
            <a href="/feedback" className="text-muted-foreground hover:text-foreground transition-colors duration-150">Feedback</a>
            <a href="/about" className="text-muted-foreground hover:text-foreground transition-colors duration-150">About</a>
            <a href="/terms" className="text-muted-foreground hover:text-foreground transition-colors duration-150">Terms</a>
            <a href="/privacy" className="text-muted-foreground hover:text-foreground transition-colors duration-150">Privacy</a>
          </div>
        </div>
      </div>
    </SidebarLayout>
  )
}
