import type { Metadata } from 'next'
import { OFFERED_FORMATS, type PokemonFormat } from '@/lib/formats'

export const SITE_NAME = 'DraftPokemon'
export const FAN_DISCLAIMER =
  'Fan-made; not affiliated with Nintendo, Creatures, GAME FREAK or The Pokémon Company.'

export function siteUrl(): string {
  // trim(): the production env value carries a trailing newline (see sitemap.ts)
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://draftpokemon.com').trim().replace(/\/$/, '')
}

// Listing order: Champions newest first, then VGC newest first, then Smogon, then custom.
const FORMAT_ORDER = [
  'vgc-reg-md', 'vgc-reg-mc', 'vgc-reg-mb', 'vgc-reg-ma',
  'vgc-reg-i', 'vgc-reg-h', 'vgc-reg-g', 'vgc-reg-f', 'vgc-reg-e', 'vgc-reg-c', 'vgc-reg-a',
  'gen9-ou', 'gen6-ou', 'gen6-ru',
  'budget-balanced', 'unrestricted',
]

/** Every format a new draft can use, in SEO listing order. */
export function listedFormats(): PokemonFormat[] {
  const rank = (id: string) => {
    const i = FORMAT_ORDER.indexOf(id)
    return i === -1 ? FORMAT_ORDER.length : i
  }
  return [...OFFERED_FORMATS].sort((a, b) => rank(a.id) - rank(b.id))
}

export interface FormatContent {
  /** One-line summary for the /formats index. */
  tagline: string
  /** 2-3 explainer paragraphs. */
  paragraphs: string[]
  rosterSize: string
  budget: string
  faq: Array<{ q: string; a: string }>
}

const BESPOKE: Record<string, Pick<FormatContent, 'tagline' | 'paragraphs'>> = {
  'vgc-reg-md': {
    tagline: 'The current Pokémon Champions doubles pool and the default format on DraftPokemon.',
    paragraphs: [
      'Regulation M-D is the live Pokémon Champions ruleset (December 2, 2026 to March 3, 2027) and the default format on DraftPokemon. It keeps every species from M-C and adds 23 more, including the first sub-legendaries in Champions: Heatran, Latias, Latios, the Regis and the Swords of Justice. Grumpig, Flygon, Zangoose, Seviper, Kecleon, Porygon-Z, Cryogonal, Grafaiai, Flamigo, Dondozo and Tatsugiri join them.',
      'The built-in pool below lists species. M-D brings four new Mega species (Heatran, Tatsugiri, Latias and Latios), and Champions allows one Mega Evolution per battle, so many leagues want Megas priced on their own. Megas and regional or alternate forms can be drafted as separate, separately priced picks when the host turns on separate Mega and forme pricing (snake drafts) or imports a custom points pool (CSV).',
      'Point values on this page come from the same pricing the draft room uses, so the numbers you see here are what a pick will cost when your league starts.',
    ],
  },
  'vgc-reg-mc': {
    tagline: 'The previous Pokémon Champions doubles pool, still selectable for tournaments that have not switched.',
    paragraphs: [
      'Regulation M-C is the previous Pokémon Champions ruleset (September 8 to December 1, 2026), still selectable for tournaments that have not switched to M-D. It keeps the doubles structure of the earlier M rulesets and widens the pool again, so a 10 or 12 coach league can fill rosters without anyone being forced into filler picks.',
      'The built-in pool below lists species. Champions allows one Mega Evolution per battle, so many leagues want Megas priced on their own. Megas and regional or alternate forms can be drafted as separate, separately priced picks when the host turns on separate Mega and forme pricing (snake drafts) or imports a custom points pool (CSV), so a coach who wants Mega Charizard Y has to spend a pick and the points on it.',
      'Point values on this page come from the same pricing the draft room uses, so the numbers you see here are what a pick will cost when your league starts.',
    ],
  },
  'vgc-reg-mb': {
    tagline: 'The second Pokémon Champions ruleset, a middle-sized pool for mid-season leagues.',
    paragraphs: [
      'Regulation M-B was the second Pokémon Champions ruleset. It added a small batch of species to M-A, which makes it a good pick for leagues that want a familiar meta with a little more room on the board.',
      'Many leagues keep running M-B after the official switch because the pool is large enough for eight teams but small enough that every coach knows the threats. The built-in pool lists species only. Megas and regional or alternate forms can be drafted as separate, separately priced picks when the host turns on separate Mega and forme pricing (snake drafts) or imports a custom points pool (CSV).',
      'Use it when your group started a season on M-B and wants a rematch on identical rules, or when you prefer a tighter pool than the current regulation.',
    ],
  },
  'vgc-reg-ma': {
    tagline: 'The launch Pokémon Champions pool: the smallest board and the fastest drafts.',
    paragraphs: [
      'Regulation M-A was the launch ruleset for Pokémon Champions. Its pool is the smallest of the four, which makes for short drafts and hard choices: almost every viable Pokémon is contested.',
      'Small pools reward coaches who plan a back-up for every early pick. If you run a six or eight team league, M-A keeps prices meaningful all the way to the last round.',
      'The built-in pool lists species only. Megas and regional or alternate forms can be drafted as separate, separately priced picks when the host turns on separate Mega and forme pricing (snake drafts) or imports a custom points pool (CSV).',
    ],
  },
  'vgc-reg-i': {
    tagline: 'Scarlet & Violet doubles with up to two restricted legendaries per team.',
    paragraphs: [
      'Regulation I is the Scarlet and Violet doubles ruleset that allows two restricted legendaries on one team. In a draft league that turns the first round into a scramble for the box-art legends, so most leagues price them near the top of the budget.',
      'Paradox Pokémon, sub-legendaries and HOME transfers are all legal, so the pool is wide. Only Mythicals are banned. Expect high point values at the top end and plenty of cheap support picks later on.',
      'If your group likes big, flashy teams and is happy to spend most of the budget on two or three cornerstone picks, Reg I is a strong choice.',
    ],
  },
  'vgc-reg-h': {
    tagline: 'Doubles with every legendary, mythical and paradox Pokémon banned.',
    paragraphs: [
      'Regulation H removes every legendary, mythical and paradox Pokémon. What is left is a pool of regular species from the Paldea, Kitakami and Blueberry dexes, which makes it one of the most balanced boards for a points draft.',
      'Without restricted legends soaking up the budget, coaches spread points more evenly. Mid-cost picks matter a lot, and the draft rewards a clear team plan over grabbing the single strongest Pokémon.',
      'Reg H is a good first format for a new league because almost every Pokémon in the pool is a reasonable pick.',
    ],
  },
  'vgc-reg-g': {
    tagline: 'Doubles with one restricted legendary per team, as played at Worlds 2024.',
    paragraphs: [
      'Regulation G allows one restricted legendary per team, with sub-legendaries and paradox Pokémon also legal. In a draft, each coach usually builds around a single legend and fills the rest of the roster with support.',
      'Because each team can only use one restricted, leagues often set a price cap so a coach cannot draft two expensive legends and bench one. DraftPokemon supports price caps on the create-draft page.',
      'Reg G suits groups that want a clear centrepiece on every team without the double-legend chaos of Reg I.',
    ],
  },
  'gen9-ou': {
    tagline: 'Smogon singles OU for Scarlet & Violet, the standard singles draft board.',
    paragraphs: [
      'Gen 9 OU follows the Smogon OverUsed tier for Scarlet and Violet singles. Draft leagues built on OU usually run larger rosters than VGC leagues, because singles teams need answers to more threats across a season.',
      'Point values here follow tier placement: the strongest OU threats cost the most, with lower-tier Pokémon available as cheap role players. That makes late rounds useful for hazard setters, pivots and niche checks.',
      'If your league plays on Showdown with weekly singles matches, Gen 9 OU is the default choice.',
    ],
  },
}

function categoryLabel(format: PokemonFormat): string {
  if (format.category === 'vgc') return format.id.startsWith('vgc-reg-m') ? 'Pokémon Champions doubles' : 'VGC doubles'
  if (format.category === 'smogon') return 'Smogon singles'
  return 'custom'
}

function fallback(format: PokemonFormat): Pick<FormatContent, 'tagline' | 'paragraphs'> {
  const kind = categoryLabel(format)
  return {
    tagline: format.description,
    paragraphs: [
      `${format.name} is a ${kind} ruleset you can run as a draft league on DraftPokemon. ${format.description}`,
      `Every Pokémon in the pool below has a point value. Coaches take turns picking until their roster is full or their budget runs out, and once a Pokémon is drafted nobody else can take it.`,
      `Use this page to check what is legal and how much each pick costs before you set up your league, then start a draft with the same pricing in a couple of clicks.`,
    ],
  }
}

const CSV_NOTE =
  'Megas and regional or alternate forms can be drafted as separate, separately priced picks when the host turns on separate Mega and forme pricing (snake drafts) or imports a custom points pool (CSV)'

/**
 * Smallest budget that always fills a roster of `rosterSize` in a points draft
 * of `teams`, even if the other coaches take the cheapest Pokemon first: the
 * last `rosterSize` of the teams x rosterSize cheapest costs. Free (<= 0)
 * Pokemon cost 0. Infinity when the pool is too small.
 */
export function minimumFillBudget(costs: number[], teams: number, rosterSize: number): number {
  const sorted = costs.map((c) => Math.max(0, c)).sort((a, b) => a - b)
  if (sorted.length < teams * rosterSize) return Infinity
  return sorted.slice((teams - 1) * rosterSize, teams * rosterSize).reduce((s, c) => s + c, 0)
}

/** Round up to a friendly number: 10s up to 100, 25s up to 500, then 50s. */
export function niceBudget(n: number): number {
  const step = n <= 100 ? 10 : n <= 500 ? 25 : 50
  return Math.max(step, Math.ceil(n / step) * step)
}

/** A comfortable budget (worst-case fill + 10%, rounded up) for this pool and setup. */
export function suggestedBudget(costs: number[], teams: number, rosterSize: number): number | null {
  const min = minimumFillBudget(costs, teams, rosterSize)
  return Number.isFinite(min) ? niceBudget(min * 1.1) : null
}

/** Share of the priciest rosters a coach can pay for: stars cost something, and every roster still fits. */
const TOP_ROSTER_SHARE = 0.65

/**
 * The budget a format page recommends. suggestedBudget only covers the cheapest full draft, which in a pool
 * with plenty of cheap Pokemon is less than one star costs, so this also takes a share of what each coach
 * would pay if the league drafted its most expensive Pokemon. Copy only: no draft or mock draft reads it.
 */
function pageBudget(costs: number[], teams: number, rosterSize: number): number | null {
  const min = suggestedBudget(costs, teams, rosterSize)
  if (min == null) return null
  const top = [...costs].sort((a, b) => b - a).slice(0, teams * rosterSize).reduce((s, c) => s + c, 0) / teams
  return Math.max(min, niceBudget(top * TOP_ROSTER_SHARE))
}

/** Typical league size the format pages size their budget for. */
export function typicalSetup(format: PokemonFormat, poolSize: number): { teams: number; rosterSize: number } {
  const rosterSize = format.gameType === 'singles' ? 10 : 8
  return { teams: Math.max(2, Math.min(8, Math.floor(poolSize / rosterSize))), rosterSize }
}

/** `poolCosts`: one cost per Pokemon in the built-in pool (the budget is derived from it). */
export function getFormatContent(format: PokemonFormat, poolCosts: number[] = []): FormatContent {
  const base = BESPOKE[format.id] ?? fallback(format)
  const singles = format.gameType === 'singles'
  const rosterSize = singles ? '10-12 Pokémon per coach' : '8-10 Pokémon per coach'
  const setup = typicalSetup(format, poolCosts.length)
  const points = pageBudget(poolCosts, setup.teams, setup.rosterSize)
  const budget = points == null
    ? 'Depends on your pool'
    : `${points} points per coach (${setup.teams} coaches, ${setup.rosterSize} Pokémon each)`
  const megas = format.id.startsWith('vgc-reg-m') || format.id === 'gen6-ou' || format.id === 'gen6-ru'
  return {
    ...base,
    rosterSize,
    budget,
    faq: [
      {
        q: `How many Pokémon should each coach draft in ${format.shortName}?`,
        a: `For ${singles ? 'singles' : 'doubles'} we suggest ${rosterSize}. That gives every coach spare picks for different opponents without draining the pool. DraftPokemon lets you choose anywhere from 3 to 15.`,
      },
      {
        q: `What budget works for a ${format.shortName} points draft?`,
        a: points == null
          ? 'Set the budget from your own pool: it must cover the cheapest Pokémon for every roster slot. The create-draft page checks this for you.'
          : `${points} points per coach fits ${setup.teams} coaches drafting ${setup.rosterSize} Pokémon each with the point values on this page, with room for a few top-end picks. Raise it for bigger rosters or more stars per team; going much lower can leave rosters unable to fill.`,
      },
      {
        q: 'Snake draft or auction?',
        a: 'A snake draft is quicker and easier to run on a schedule. An auction gives every coach a shot at any Pokémon but takes longer and needs everyone online at once. Both are supported.',
      },
      {
        q: megas ? 'Can Megas be drafted as separate picks?' : 'Can two coaches draft the same Pokémon?',
        a: megas
          ? `The built-in ${format.shortName} list on this page covers species only. ${CSV_NOTE}.`
          : 'No. Every Pokémon can only be drafted once per league. When it is gone, it is gone.',
      },
      {
        q: 'What happens if a coach misses their turn?',
        a: 'You can set a pick timer from 15 seconds to 24 hours. When it runs out the draft auto-picks from that coach\'s queue, or the cheapest legal Pokémon if the queue is empty, so the draft never stalls.',
      },
    ],
  }
}

/** Absolute OG image URL for a page title. */
export function ogImageUrl(title: string): string {
  return `${siteUrl()}/og-image?title=${encodeURIComponent(title)}`
}

/** Title, description, canonical address and link previews of a public page. `title` gets the site name appended by the root layout. */
export function pageMetadata(path: string, title: string, description: string): Metadata {
  const images = [ogImageUrl(title)]
  return {
    title, description,
    alternates: { canonical: `${siteUrl()}${path}` },
    openGraph: { title, description, url: `${siteUrl()}${path}`, images },
    twitter: { card: 'summary_large_image', title, description, images },
  }
}

/** JSON for a <script type="application/ld+json">, with "<" escaped so it cannot close the tag. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}
