'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Calculator, X } from 'lucide-react'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { Button } from '@/components/ui/button'
import { Eyebrow, HQCard, STATUS_FILL } from '@/components/team-hq/ui'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import type { ThreatBookState } from '@/components/prep/useThreatBook'
import type { AppliedSets } from '@/lib/prep/scouting-book'
import {
  autoThreat, EMPTY_PAIR, nextRating, pairKey, RATING_LABEL, RATINGS, THREAT_LIMITS, type AutoRating, type Rating,
} from '@/lib/prep/threat-matrix'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

const TONE: Record<Rating | AutoRating, string> = {
  favoured: STATUS_FILL.good, even: STATUS_FILL.neutral, risky: STATUS_FILL.warn, threat: STATUS_FILL.bad,
  noanswer: 'bg-red-700 text-white dark:bg-red-700 dark:text-white',
}
/** Pills are narrow so two or three opponents fit beside the names on a phone. */
const SHORT: Partial<Record<Rating | AutoRating, string>> = { favoured: 'Good', noanswer: 'No ans.' }

/** My Pokemon against each of theirs: an automatic hint per pair, my own rating, a note and pinned calcs. */
export function ThreatMatrix({ mine, theirs, chosen, data, scouted, threats, onOpenCalc }: {
  mine: PrepMon[]
  theirs: PrepMon[]
  /** Pick ids chosen in Build. */
  chosen: string[]
  data: PrepData | null
  scouted: AppliedSets
  threats: ThreatBookState
  onOpenCalc?: (minePick: string, theirPick: string) => void
}) {
  const rules = usePrepRules()
  const uid = useId().replace(/:/g, '')
  const built = useMemo(() => chosen.map(id => mine.find(m => m.pickId === id)).filter((m): m is PrepMon => !!m), [chosen, mine])
  const [full, setFull] = useState(false)
  const showFull = full || built.length === 0
  const rows = showFull ? mine : built
  const [open, setOpen] = useState<string | null>(null)
  const editor = useRef<HTMLDivElement>(null)
  const auto = useMemo(
    () => new Map(mine.flatMap(m => theirs.map(t => [pairKey(m.pickId, t.pickId), autoThreat(m, t, data, rules, scouted)] as const))),
    [mine, theirs, data, rules, scouted],
  )

  useEffect(() => { if (open) editor.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }) }, [open])

  const { book, patch, unpin } = threats
  const openMine = rows.find(m => open?.startsWith(`${m.pickId}|`))
  const openTheirs = theirs.find(t => open?.endsWith(`|${t.pickId}`))
  const pair = (open && book.pairs[open]) || EMPTY_PAIR

  return (
    <HQCard data-threat-matrix className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Rows" className="flex gap-0.5 rounded-lg border bg-muted p-0.5">
          {[{ on: !showFull, label: `Your Build ${built.length || 6}`, disabled: !built.length, set: false }, { on: showFull, label: 'Full Roster', disabled: false, set: true }].map(b => (
            <button key={b.label} type="button" aria-pressed={b.on} disabled={b.disabled} onClick={() => setFull(b.set)}
              className={cn('min-h-11 rounded-md px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 md:min-h-8',
                b.on ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
              {b.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Tap a cell to open it, tap again to change your rating. Only you see this.</p>
      </div>

      <div className="overflow-x-auto" data-threat-scroll>
        <table aria-label="Threat matrix" className="border-separate border-spacing-1 text-xs">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-[1] bg-card pr-1 text-left font-medium text-muted-foreground !shadow-none">You ↓ / Them →</th>
              {theirs.map(t => (
                <th key={t.pickId} scope="col" title={formatPokemonName(t.name)} className="min-w-[4.25rem] max-w-[5.5rem] align-bottom font-medium">
                  <PokemonSprite pokemonId={t.pokemonId} pokemonName={t.name} className="mx-auto h-10 w-10 object-contain" />
                  <span className="line-clamp-2 break-words leading-tight">{formatPokemonName(t.name)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(m => (
              <tr key={m.pickId}>
                <th scope="row" className="sticky left-0 z-[1] w-24 min-w-24 bg-card !shadow-none pr-1 text-left font-medium sm:w-40 sm:min-w-40">
                  <span className="flex flex-col items-start sm:flex-row sm:items-center sm:gap-2">
                    <PokemonSprite pokemonId={m.pokemonId} pokemonName={m.name} className="h-8 w-8 shrink-0 object-contain" />
                    <span className="min-w-0 max-w-full break-words leading-tight">{formatPokemonName(m.name)}</span>
                  </span>
                </th>
                {theirs.map(t => {
                  const key = pairKey(m.pickId, t.pickId)
                  const p = book.pairs[key]
                  const rating = p?.rating ?? auto.get(key)!.rating
                  const extras = [p?.note && 'note', p?.pins.length && `${p.pins.length} pinned`].filter(Boolean)
                  return (
                    <td key={t.pickId} className="p-0">
                      <button
                        type="button"
                        data-threat-cell={rating}
                        aria-expanded={open === key}
                        aria-controls={`${uid}-pair`}
                        aria-label={`${formatPokemonName(m.name)} into ${formatPokemonName(t.name)}: ${rating === 'favoured' ? 'Good (Favoured)' : RATING_LABEL[rating]}${p?.rating ? ', your rating' : ', automatic'}${extras.length ? `, ${extras.join(', ')}` : ''}`}
                        onClick={() => (open === key ? patch(key, { rating: nextRating(p?.rating) }) : setOpen(key))}
                        className={cn('relative flex h-11 w-full min-w-[4.25rem] items-center justify-center rounded-md border px-1 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          TONE[rating], p?.rating ? 'border-current' : 'border-dashed border-foreground/30',
                          open === key && 'ring-2 ring-primary')}
                      >
                        {SHORT[rating] ?? RATING_LABEL[rating]}
                        {extras.length > 0 && <span aria-hidden data-has-extra className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-current" />}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Dashed = automatic hint from super-effective hits and Speed. Solid = yours. A dot marks a note or pinned calc.
      </p>

      <div id={`${uid}-pair`} ref={editor} className="scroll-mb-24 scroll-mt-32">
        {open && openMine && openTheirs && (
          <section data-threat-pair aria-label={`${formatPokemonName(openMine.name)} into ${formatPokemonName(openTheirs.name)}`} className="space-y-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="break-words text-sm font-semibold">{formatPokemonName(openMine.name)} into {formatPokemonName(openTheirs.name)}</h4>
                <p className="text-xs text-muted-foreground">Hint: {RATING_LABEL[auto.get(open)!.rating]}. {auto.get(open)!.reason}</p>
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label="Close pair" className="-mr-1 -mt-1 h-11 w-11 shrink-0 md:h-8 md:w-8" onClick={() => setOpen(null)}><X className="h-4 w-4" /></Button>
            </div>
            <div role="group" aria-label="Your rating" className="flex flex-wrap gap-1.5">
              {([undefined, ...RATINGS] as const).map(r => (
                <button key={r ?? 'auto'} type="button" aria-pressed={pair.rating === r} onClick={() => patch(open, { rating: r })}
                  className={cn('min-h-11 rounded-full border px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8',
                    r ? TONE[r] : 'bg-background', pair.rating === r ? 'ring-2 ring-primary' : 'opacity-80 hover:opacity-100')}>
                  {r ? RATING_LABEL[r] : 'Auto'}
                </button>
              ))}
            </div>
            <label htmlFor={`${uid}-note`} className="block text-xs font-medium text-muted-foreground">Note
              <input id={`${uid}-note`} name="threat-note" value={pair.note} maxLength={THREAT_LIMITS.note} autoComplete="off"
                placeholder="e.g. Fake Out turn 1, then switch" onChange={e => patch(open, { note: e.target.value })}
                className="mt-1 h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring md:h-9" />
            </label>
            <div className="space-y-1">
              <Eyebrow>Pinned calcs</Eyebrow>
              {pair.pins.length > 0 ? (
                <ul className="divide-y rounded-md border bg-background">
                  {pair.pins.map(line => (
                    <li key={line} className="flex items-center gap-2 pl-2 text-sm">
                      <span className="min-w-0 flex-1 break-words py-1.5 tabular-nums">{line}</span>
                      <Button type="button" variant="ghost" size="icon" aria-label={`Unpin ${line}`} className="h-11 w-11 shrink-0 md:h-8 md:w-8" onClick={() => unpin(open, line)}><X className="h-4 w-4" /></Button>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-xs text-muted-foreground">None yet. Run a calc, then “Pin to matchup”.</p>}
              {onOpenCalc && (
                <Button type="button" variant="outline" size="sm" className="mt-1 h-11 md:h-8" onClick={() => onOpenCalc(openMine.pickId, openTheirs.pickId)}>
                  <Calculator className="mr-1 h-4 w-4" aria-hidden />Open in Damage calc
                </Button>
              )}
            </div>
          </section>
        )}
      </div>
    </HQCard>
  )
}
