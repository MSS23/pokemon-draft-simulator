'use client'

import { Fragment, type CSSProperties, type ReactNode } from 'react'
import { Check, Lock } from 'lucide-react'
import { SlantedTypeStrip, type PanelMon } from '@/components/pokemon/SlantedTypePanel'
import { teamInitials } from '@/components/league/TeamIcon'
import { cn } from '@/lib/utils'
import { readableTextColor } from '@/utils/team-colors'

export interface VsSide {
  name: string
  /** The team's colour on this page (#rrggbb): fills the avatar, and the side edge when nobody here is "you". */
  color: string
  /** One short line under the name: record, coach. */
  detail?: ReactNode
  /** Drafted roster, shown as a sprite strip. */
  mons?: PanelMon[]
}

export interface VsBannerProps {
  /** Gold line above the names, e.g. "Match preview · Week 4". */
  eyebrow: string
  home: VsSide
  away: VsSide
  /** Which side the viewer plays. Turns the edges blue (you) and red (opponent) and adds a "You" tag. */
  you?: 'home' | 'away' | null
  /** Series score. Without one the banner says VS. */
  score?: readonly [number, number] | null
  /** What the score counts, e.g. "Series" or "KOs". */
  scoreLabel?: string
  winner?: 'home' | 'away' | null
  /** Facts in one line: format, date, status. Empty entries are dropped. */
  meta?: ReactNode[]
  /** Shows the lock marker: only the viewer can see what this page holds. */
  privateNote?: string
  /** The one main button for this match state: full width on phones. The banner is dark in both themes, so the normal variants read well on it. */
  primary?: ReactNode
  /** Everything else, in one compact row under the main button on phones and beside it from sm. */
  actions?: ReactNode
  /** Page title level. The banner is a section heading (h2) unless it is the page's title. */
  as?: 'h1' | 'h2'
  className?: string
  children?: ReactNode
}

/** Shares the banner grid's rows (subgrid), so both names start on one line and both records sit on one line, however long a name is. */
function Side({ side, end, isYou, won }: { side: VsSide; end?: boolean; isYou: boolean; won: boolean }) {
  return (
    <div className={cn('row-span-3 grid min-w-0 grid-rows-subgrid justify-items-center gap-x-3 text-center lg:row-span-2 lg:text-left',
      end ? 'lg:grid-cols-[minmax(0,1fr)_auto] lg:justify-items-end lg:text-right' : 'lg:grid-cols-[auto_minmax(0,1fr)] lg:justify-items-start')}>
      <span aria-hidden className={cn('mb-1 grid size-11 place-items-center rounded-full font-display text-sm font-bold sm:size-14 sm:text-lg lg:row-span-2 lg:row-start-1 lg:mb-0 lg:self-center', end && 'lg:col-start-2')}
        style={{ backgroundColor: side.color, color: readableTextColor(side.color) }}>
        {teamInitials(side.name)}
      </span>
      <p data-vs-name className={cn('line-clamp-3 max-w-full font-display text-lg font-bold leading-tight tracking-tight text-white [overflow-wrap:anywhere] sm:text-2xl lg:row-start-1 xl:text-[28px]', end ? 'lg:col-start-1' : 'lg:col-start-2')}>{side.name}</p>
      {(side.detail || isYou || won) && (
        <p data-vs-detail className={cn('flex max-w-full flex-wrap items-baseline justify-center gap-x-2 gap-y-1 text-sm text-[var(--broadcast-muted)] lg:row-start-2', end ? 'lg:col-start-1 lg:justify-end' : 'lg:col-start-2 lg:justify-start')}>
          {isYou && <span className="rounded-full bg-[var(--side-you)] px-2 text-xs font-bold leading-5 text-white">You</span>}
          {won && <span className="inline-flex items-center gap-1 font-semibold text-white"><Check aria-hidden className="size-3.5" />Winner</span>}
          {side.detail}
        </p>
      )}
    </div>
  )
}

/** The match header used on League Home, match preview, prep and result pages: who plays whom, on navy. */
export function VsBanner({ eyebrow, home, away, you = null, score, scoreLabel = 'Series', winner, meta = [], privateNote, primary, actions, as: Heading = 'h2', className, children }: VsBannerProps) {
  const facts = meta.filter(fact => fact != null && fact !== false && fact !== '')
  const edge = (side: 'home' | 'away') => !you ? { home, away }[side].color : side === you ? 'var(--side-you)' : 'var(--side-opponent)'
  const strips = [{ ...home, edge: edge('home'), end: false }, { ...away, edge: edge('away'), end: true }].filter(side => side.mons?.length)
  return (
    <section
      data-vs-banner
      className={cn('vs-banner dark px-5 py-5 sm:px-8 sm:py-6', className)}
      style={{ '--vs-home': edge('home'), '--vs-away': edge('away') } as CSSProperties}
    >
      <Heading className="sr-only">{home.name} vs {away.name}</Heading>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-center">
        <p className="font-display text-xs font-bold uppercase tracking-[0.14em] text-[var(--broadcast-gold)] sm:text-[13px]">{eyebrow}</p>
        {privateNote && (
          <p className="inline-flex items-center gap-1 rounded-full border border-[var(--broadcast-line)] bg-[var(--broadcast-panel)] px-2 py-0.5 text-xs text-[var(--broadcast-muted)]">
            <Lock aria-hidden className="size-3" />{privateNote}
          </p>
        )}
      </div>
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[auto_auto_auto] gap-x-3 gap-y-1 sm:mt-4 sm:gap-x-6 lg:grid-rows-[auto_auto]">
        <Side side={home} isYou={you === 'home'} won={winner === 'home'} />
        <div className="row-span-3 self-center text-center lg:row-span-2">
          <p className="whitespace-nowrap font-display text-[32px] font-bold leading-none tabular-nums tracking-tight text-white sm:text-[40px]">
            {score
              ? <>{score[0]}<span aria-hidden className="text-[var(--broadcast-muted)]"> – </span><span className="sr-only"> to </span>{score[1]}</>
              : <span aria-hidden>VS</span>}
          </p>
          {score && <p className="mt-1 text-xs font-semibold text-[var(--broadcast-muted)]">{scoreLabel}</p>}
        </div>
        <Side side={away} end isYou={you === 'away'} won={winner === 'away'} />
      </div>
      {facts.length > 0 && (
        <p className="mt-3 text-center text-sm text-[var(--broadcast-muted)] sm:mt-4">
          {facts.map((fact, i) => <Fragment key={i}>{i > 0 && <span aria-hidden> · </span>}{fact}</Fragment>)}
        </p>
      )}
      {strips.length > 0 && (
        <div data-vs-strips className={cn('mt-3 grid gap-2 sm:mt-4', strips.length === 2 && 'md:grid-cols-2 md:gap-x-10 lg:gap-x-16')}>
          {strips.map((side, i) => (
            <div key={i} className="min-w-0">
              {/* Whose Pokemon these are. The list itself is named for screen readers. */}
              <p aria-hidden data-vs-strip-label className={cn('mb-1 flex min-w-0 items-center gap-1.5 text-xs font-semibold text-white', side.end && 'md:flex-row-reverse')}>
                <span className="h-3 w-1 shrink-0 -skew-x-12 rounded-sm" style={{ backgroundColor: side.edge }} />
                <span className="truncate">{side.name}</span>
              </p>
              <SlantedTypeStrip compact mons={side.mons!} label={`${side.name} roster`} />
            </div>
          ))}
        </div>
      )}
      {(primary || actions) && (
        <div className="mt-4 flex flex-col justify-center gap-2 sm:flex-row sm:flex-wrap [&_a]:min-h-11 [&_button]:min-h-11">
          {primary}
          {actions && <div data-vs-actions className="flex flex-wrap justify-center gap-1 sm:gap-2 max-sm:[&>a]:flex-auto max-sm:[&>a]:px-1.5 max-sm:[&>a]:text-[13px] max-sm:[&>button]:flex-auto max-sm:[&>button]:px-1.5 max-sm:[&>button]:text-[13px]">{actions}</div>}
        </div>
      )}
      {children && <div className="mt-4 text-center text-sm text-[var(--broadcast-muted)]">{children}</div>}
    </section>
  )
}
