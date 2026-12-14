'use client'

/**
 * Team HQ design system: the one card, header, eyebrow, chip, stat bar, stat tile and
 * collapsible block every Team HQ / Matchup Prep surface uses. Tokens only (bg-card, bg-muted,
 * text-muted-foreground, border, primary); coloured fills only for Pokemon types and status.
 */
import { useId, useState, type HTMLAttributes, type ReactNode } from 'react'
import { ChevronDown, Loader2, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { formatPokemonName, getTypeColor, getTypeTextColor } from '@/utils/pokemon'

type Icon = LucideIcon

/** "water-compaction" or "Water Compaction" -> "Water Compaction". */
export const abilityLabel = (s: string) => s.replace(/-/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase())

/** Class strings, for places that cannot take the component (a Card, a <td>). */
export const HQ_CARD = 'rounded-xl border bg-card text-card-foreground p-3 sm:p-4'
export const HQ_EYEBROW = 'text-[11px] font-medium uppercase tracking-wider text-muted-foreground'
/** The one select style (native select), 44px on phones. */
export const HQ_SELECT = 'h-11 md:h-8 rounded-md border bg-background px-2 text-sm text-foreground'

/** The one card: rounded-xl border bg-card, p-3 sm:p-4. Renders a <section> (pass aria-label to make it a region). */
export function HQCard({ className, children, as: As = 'section', ...rest }: {
  className?: string
  children: ReactNode
  as?: 'section' | 'div' | 'article' | 'li' | 'header'
} & HTMLAttributes<HTMLElement>) {
  return <As className={cn(HQ_CARD, 'min-w-0', className)} {...rest}>{children}</As>
}

/** The one section header: 16px icon + text-sm semibold title, optional muted hint line, optional right-aligned action. */
export function SectionHeader({ icon: IconC, title, hint, action, as: As = 'h3', id, className }: {
  icon?: Icon
  title: ReactNode
  /** Muted line under the title: a count or a hint. */
  hint?: ReactNode
  /** Right-aligned control (select, button, link). */
  action?: ReactNode
  as?: 'h2' | 'h3' | 'h4' | 'h5'
  id?: string
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-2', className)}>
      <div className="min-w-0">
        <As id={id} className="flex items-center gap-2 text-sm font-semibold leading-snug">
          {IconC && <IconC className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="min-w-0 break-words">{title}</span>
        </As>
        {hint != null && hint !== false && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  )
}

/** The one tiny label: 11px uppercase tracking-wider muted. */
export function Eyebrow({ children, as: As = 'p', className }: { children: ReactNode; as?: 'p' | 'span' | 'h4' | 'h5' | 'dt'; className?: string }) {
  return <As className={cn(HQ_EYEBROW, className)}>{children}</As>
}

/** Type label on the official type colour (text colour from getTypeTextColor for contrast). */
export function TypeChip({ type, className }: { type: string; className?: string }) {
  return (
    <span
      data-type-chip={type}
      className={cn('inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none', className)}
      style={{ background: getTypeColor(type), color: getTypeTextColor(type) }}
    >
      {type}
    </span>
  )
}

const CHIP = 'inline-flex min-w-0 items-center gap-1 rounded-full border bg-background px-2 py-1 text-xs leading-none'
/** The chip class, for a chip that is not a move or a Pokemon (a type hole with its count). */
export const HQ_CHIP = CHIP

/** App header height: 2px accent + h-12 row + 1px border (src/components/layout/Header.tsx). Sticky bars sit below it. */
export const APP_HEADER_PX = 51
/** Height of a sticky section nav under the app header (h-11). */
export const SECTION_NAV_PX = 44

/** Defence heat scale for one type-chart cell: immune blue, resist green, weak red (same pairs as the Team HQ matrix). */
export const multCellClass = (mult: number) =>
  mult === 0 ? 'bg-blue-100 text-blue-900 dark:bg-blue-900/50 dark:text-blue-200'
  : mult < 0.5 ? 'bg-green-200 text-green-900 dark:bg-green-800/60 dark:text-green-100'
  : mult < 1 ? 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-200'
  : mult > 2 ? 'bg-red-200 text-red-900 dark:bg-red-800/60 dark:text-red-100 font-bold'
  : mult > 1 ? 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200'
  : ''

/** Move chip: a type-colour dot (when the type is known) + the move name. A button when onClick is given. */
export function MoveChip({ name, type, title, onClick, expanded, className }: {
  name: string
  type?: string | null
  title?: string
  onClick?: () => void
  /** For a chip that toggles a detail line: sets aria-expanded and a ring while open. */
  expanded?: boolean
  className?: string
}) {
  const body = (
    <>
      {type && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: getTypeColor(type) }} />}
      <span className="break-words">{name}</span>
    </>
  )
  return onClick ? (
    <button type="button" onClick={onClick} title={title} aria-expanded={expanded} className={cn(CHIP, 'hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', expanded && 'ring-2 ring-foreground', className)}>{body}</button>
  ) : (
    <span title={title} className={cn(CHIP, className)}>{body}</span>
  )
}

/** Pokemon chip: 20px sprite + formatted name (+ optional trailing tag). */
export function MonChip({ id, name, tag, className }: { id?: string | null; name: string; tag?: ReactNode; className?: string }) {
  return (
    <span className={cn(CHIP, 'py-0.5 pl-0.5', className)}>
      {id ? <PokemonSprite pokemonId={id} pokemonName={name} className="h-5 w-5 shrink-0 object-contain" /> : <span className="w-0.5" />}
      <span className="break-words">{formatPokemonName(name)}</span>
      {tag != null && <span className="text-muted-foreground">{tag}</span>}
    </span>
  )
}

/** The one stat bar row: label, h-1.5 track with a primary fill (amber for Speed), value right-aligned. */
export function StatBar({ label, value, max = 180, speed = false, className }: {
  label: string
  value: number | null | undefined
  /** The value that fills the bar; higher values are capped. */
  max?: number
  speed?: boolean
  className?: string
}) {
  const v = value ?? 0
  return (
    <div data-stat-bar={label} className={cn('grid grid-cols-[2.25rem_minmax(0,1fr)_2.25rem] items-center gap-2 text-xs', speed && 'font-semibold', className)}>
      <span className={speed ? 'text-foreground' : 'text-muted-foreground'}>{label}</span>
      <span aria-hidden className="h-1.5 rounded-full bg-muted">
        <span className={cn('block h-1.5 rounded-full', speed ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${Math.min(100, (v / max) * 100)}%` }} />
      </span>
      <span className="text-right tabular-nums">{value ?? '–'}</span>
    </div>
  )
}

const TONE: Record<'good' | 'warn' | 'bad', string> = {
  good: 'text-green-700 dark:text-green-400',
  warn: 'text-amber-700 dark:text-amber-400',
  bad: 'text-red-700 dark:text-red-400',
}

/** The one stat tile: eyebrow label over a bold tabular number. Use inside a <dl>. */
export function StatTile({ label, value, tone, className }: { label: string; value: ReactNode; tone?: 'good' | 'warn' | 'bad'; className?: string }) {
  return (
    <div data-stat-tile={label} className={cn('min-w-0 rounded-lg border bg-background px-2 py-1.5', className)}>
      <dt className="text-[10px] font-medium uppercase leading-tight tracking-wider text-muted-foreground break-words">{label}</dt>
      <dd className={cn('text-sm sm:text-base font-bold tabular-nums leading-tight', tone && TONE[tone])}>{value}</dd>
    </div>
  )
}

/** Semantic status fills: the one green / amber / red / neutral pair set, with explicit dark: variants. */
export const STATUS_FILL: Record<'good' | 'warn' | 'bad' | 'neutral', string> = {
  good: 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-200',
  warn: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
  bad: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200',
  neutral: 'bg-muted text-muted-foreground',
}

/** Small status pill (Covered / Missing, Weak / Resist). */
export function StatusPill({ tone, children, className }: { tone: keyof typeof STATUS_FILL; children: ReactNode; className?: string }) {
  return <span className={cn('inline-block shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-tight', STATUS_FILL[tone], className)}>{children}</span>
}

/** Tidy empty state: muted icon, one line, what to do. */
export function EmptyState({ icon: IconC, text, hint, className }: { icon?: Icon; text: string; hint?: string; className?: string }) {
  return (
    <div className={cn('flex items-start gap-2 text-sm text-muted-foreground', className)}>
      {IconC && <IconC className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
      <p><span className="text-foreground">{text}</span>{hint && <> {hint}</>}</p>
    </div>
  )
}

/** The one loading state: a single inline line with a 16px spinner. */
export function LoadingLine({ text, className }: { text: string; className?: string }) {
  return (
    <p role="status" className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)}>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      {text}
    </p>
  )
}

/** "+N more" / "Show fewer" (or "Show all N") toggle for a capped list. 44px on phones. */
export function ShowMoreButton({ expanded, hidden, onToggle, allLabel, className }: {
  expanded: boolean
  /** How many items the collapsed list hides. */
  hidden: number
  onToggle: () => void
  /** Collapsed label; default "+N more". */
  allLabel?: string
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className={cn('inline-flex min-h-11 md:min-h-7 items-center rounded-full border px-2.5 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
    >
      {expanded ? 'Show fewer' : allLabel ?? `+${hidden} more`}
    </button>
  )
}

/** md and up; false on the server and the first client render, so hydration never mismatches. */
export const DESKTOP_QUERY = '(min-width: 768px)'

/**
 * Accessible collapsible block: a 44px button (aria-expanded, aria-controls, chevron) and a body that
 * unmounts when closed. defaultOpenDesktop = closed below md, open from md (until the user toggles).
 */
export function CollapsibleBlock({ title, summary, defaultOpen = false, defaultOpenDesktop = false, icon: IconC, badge, children, className, bodyClassName, headingLevel = 'h4' }: {
  title: ReactNode
  /** One-line hint under the title while collapsed. */
  summary?: ReactNode
  defaultOpen?: boolean
  /** Closed below md, open from md. Wins over defaultOpen. */
  defaultOpenDesktop?: boolean
  icon?: Icon
  /** Right-aligned status (a Badge, a count). */
  badge?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  /** null: no heading wrapper (a plain disclosure such as "Show moves"). */
  headingLevel?: 'h3' | 'h4' | 'h5' | 'h6' | null
}) {
  const desktop = useMediaQuery(DESKTOP_QUERY)
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? (defaultOpenDesktop ? desktop : defaultOpen)
  const bodyId = useId()
  const H = headingLevel ?? 'div'
  return (
    <div data-collapsible className={cn('min-w-0', className)}>
      <H className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setUserOpen(!open)}
          className="flex min-h-11 md:min-h-9 w-full items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {IconC && <IconC className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold leading-snug break-words">{title}</span>
            {!open && summary != null && summary !== false && <span className="block text-xs font-normal text-muted-foreground break-words">{summary}</span>}
          </span>
          {badge}
          <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </H>
      {open && <div id={bodyId} className={cn('pt-2', bodyClassName)}>{children}</div>}
    </div>
  )
}
