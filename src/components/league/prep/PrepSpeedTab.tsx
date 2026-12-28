'use client'

import { useMemo, useState } from 'react'
import { Gauge } from 'lucide-react'
import { CollapsibleBlock, DESKTOP_QUERY, HQCard, HQ_SELECT, SectionHeader, ShowMoreButton } from '@/components/team-hq/ui'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PrepSyncStatus } from '@/components/prep/PrepSyncStatus'
import { usePrepState } from '@/components/prep/usePrepState'
import { useScoutingBook } from '@/components/prep/useScoutingBook'
import { toId } from '@/lib/prep/ids'
import type { AppliedSets } from '@/lib/prep/scouting-book'
import {
  readItem, readSpeedOverrides, speedFacts, SPEED_NATURE, SPEED_TOGGLES, speedTiers, toggleSpeedOption,
  type SpeedMon, type SpeedOptions, type SpeedOverride, type SpeedOverrides, type SpeedRow, type SpeedSide,
} from '@/lib/prep/speed-tiers'
import type { PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { MonLabel, SideTag } from './shared'

export { SPEED_TOGGLES }

/** Ladder rows shown before "Show all N": phones / md and up. */
export const LADDER_CAP_MOBILE = 12
export const LADDER_CAP_DESKTOP = 20

/** Items with a Speed effect the ladder knows, offered in the read's item box. */
const SPEED_ITEMS = ['Choice Scarf', 'Booster Energy', 'Iron Ball']

export const toSpeedMon = (side: SpeedSide, overrides: SpeedOverrides = {}, scouted: AppliedSets = {}) => (m: PrepMon): SpeedMon => {
  const read = side === 'them' ? overrides[m.pickId] : undefined
  // My read and a pasted set both win over a scouted set; an item left blank in a read is not known, so it falls through.
  const seen = side === 'them' && !m.set ? scouted[m.pickId] : undefined
  const ability = m.set?.ability ?? seen?.ability
  const item = m.set?.item ?? seen?.item
  return {
    pickId: m.pickId,
    name: m.name,
    side,
    baseSpe: m.stats!.spe,
    base: m.stats ?? undefined,
    // A pasted or scouted set has one ability; otherwise every possible one gets its row.
    abilities: ability ? [ability] : m.abilities,
    ...(seen && { seen: true as const }),
    ...(seen?.ability && { abilitySeen: true as const }),
    ...(read
      ? { invest: read.invest, speNature: SPEED_NATURE[read.nature], item: readItem(read, item), ...(!read.item.trim() && seen?.item && { itemSeen: true as const }) }
      : { invest: m.set ? m.set.evs.spe ?? 0 : undefined, nature: m.set?.nature, item, spread: m.set?.evs, fromBuild: m.fromBuild }),
  }
}

/** Both teams' speed rows, fastest first (slowest first under Trick Room). `overrides` are your reads on theirs, `scouted` the sets you put in prep. */
export function useSpeedRows(mine: PrepMon[], theirs: PrepMon[], opts: SpeedOptions, overrides?: SpeedOverrides, scouted?: AppliedSets): SpeedRow[] {
  const rules = usePrepRules()
  return useMemo(() => speedTiers(
    [...mine.filter(m => m.stats).map(toSpeedMon('you')), ...theirs.filter(m => m.stats).map(toSpeedMon('them', overrides, scouted))],
    rules,
    opts,
  ), [mine, theirs, rules, opts, overrides, scouted])
}

/** Your private reads on the opponent's speed (spread and item), one record per matchup. */
export function useSpeedOverrides(storeKey: string | null, teamId?: string, opponentId?: string) {
  const rules = usePrepRules()
  const key = storeKey && teamId && opponentId ? `${storeKey}:speed-overrides:${teamId}:${opponentId}` : null
  const [raw, setRaw, sync] = usePrepState<unknown>(key, null)
  const overrides = useMemo(() => readSpeedOverrides(raw, rules), [raw, rules])
  const setOverride = (pickId: string, next: SpeedOverride | null) => setRaw((prev: unknown) => {
    const all = { ...readSpeedOverrides(prev, rules) }
    if (next) all[pickId] = next
    else delete all[pickId]
    return all
  })
  return { overrides, setOverride, sync }
}

const GROUPS: [string, SpeedSide | undefined][] = [['Field', undefined], ['You', 'you'], ['Them', 'them']]

/** The ladder toggles in three labelled groups (field, you, them); one sideways-scrolling row on phones. */
export function SpeedToggles({ opts, setOpts }: {
  opts: SpeedOptions
  setOpts: (fn: (o: SpeedOptions) => SpeedOptions) => void
}) {
  return (
    <div role="group" aria-label="Speed benchmarks" data-speed-toggles className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
      {GROUPS.map(([title, side]) => (
        <div key={title} role="group" aria-label={title} className="flex shrink-0 items-center gap-1.5">
          <span aria-hidden className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{title}</span>
          <div className="flex gap-0.5 rounded-lg border bg-muted p-0.5">
            {SPEED_TOGGLES.filter(t => t.side === side).map(t => (
              <button
                key={t.key}
                type="button"
                aria-pressed={!!opts[t.key]}
                aria-label={t.name === t.label ? undefined : t.name}
                onClick={() => setOpts(o => toggleSpeedOption(o, t.key))}
                className={cn(
                  'min-h-11 md:min-h-8 whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  opts[t.key] ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** One speed ladder line: speed (tabular, right-aligned), the Pokemon, its benchmark and a Speed bar. Your rows are tinted blue; `tintTheirs` tints theirs rose. */
export function SpeedLadderRow({ row, mon, max, tintTheirs = false }: { row: SpeedRow; mon: PrepMon; max: number; tintTheirs?: boolean }) {
  return (
    <li className={cn(
      'flex items-center gap-3 px-3 py-1.5',
      row.side === 'you' && 'bg-blue-50/60 dark:bg-blue-950/30',
      tintTheirs && row.side === 'them' && 'bg-rose-50/60 dark:bg-rose-950/30',
    )}>
      <span className="w-10 shrink-0 text-right text-base font-bold tabular-nums">{row.speed}</span>
      <div className="min-w-0 flex-1 space-y-1">
        {/* Full names at every width: the benchmark wraps under the name on phones, sits beside it from sm. */}
        <div className="flex min-w-0 flex-col gap-x-2 sm:flex-row sm:items-center">
          <MonLabel mon={mon} size="w-6 h-6" wrap className="flex-1 text-sm font-medium leading-snug" />
          <span data-speed-label className="min-w-0 break-words text-xs text-muted-foreground sm:max-w-[50%] sm:text-right">{row.label}</span>
        </div>
        <span aria-hidden className="block h-1.5 rounded-full bg-muted">
          <span className="block h-1.5 rounded-full bg-amber-500" style={{ width: `${Math.min(100, (row.speed / max) * 100)}%` }} />
        </span>
      </div>
      <SideTag side={row.side} />
    </li>
  )
}

/** The one speed ladder (Matchup doc and Speed tiers tab): 12 rows on phones, 20 from md, then "Show all N". */
export function SpeedLadder({ rows, mine, theirs, tintTheirs = false }: { rows: SpeedRow[]; mine: PrepMon[]; theirs: PrepMon[]; tintTheirs?: boolean }) {
  const desktop = useMediaQuery(DESKTOP_QUERY)
  const [all, setAll] = useState(false)
  const cap = desktop ? LADDER_CAP_DESKTOP : LADDER_CAP_MOBILE
  const bySide = { you: new Map(mine.map(m => [m.name, m])), them: new Map(theirs.map(m => [m.name, m])) }
  const max = Math.max(1, ...rows.map(r => r.speed))
  const shown = all ? rows : rows.slice(0, cap)
  return (
    <div className="space-y-2">
      <ol aria-label="Speed ladder" className="divide-y overflow-hidden rounded-lg border">
        {shown.map((r, i) => (
          <SpeedLadderRow key={`${r.side}-${r.name}-${r.label}-${i}`} row={r} mon={bySide[r.side].get(r.name)!} max={max} tintTheirs={tintTheirs} />
        ))}
      </ol>
      {rows.length > cap && (
        <ShowMoreButton expanded={all} hidden={rows.length - cap} allLabel={`Show all ${rows.length}`} onToggle={() => setAll(a => !a)} />
      )}
    </div>
  )
}

const FIELD = 'h-11 md:h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring'

/** Your read on each opposing Pokemon: Speed investment, nature and item. Private, per matchup. */
export function SpeedReads({ theirs, overrides, setOverride }: {
  theirs: PrepMon[]
  overrides: SpeedOverrides
  setOverride: (pickId: string, next: SpeedOverride | null) => void
}) {
  const rules = usePrepRules()
  const listId = 'speed-read-items'
  const count = Object.keys(overrides).filter(id => theirs.some(m => m.pickId === id)).length
  return (
    <div data-speed-reads className="rounded-lg border px-3">
      <CollapsibleBlock
        title="Their spreads and items"
        summary={count ? `${count} ${count === 1 ? 'read' : 'reads'} set. Private to you, saved for this matchup.` : 'Set your read on an opposing Pokémon. Private to you, saved for this matchup.'}
        headingLevel="h4"
        bodyClassName="space-y-2 pb-3"
      >
        <ul className="divide-y">
          {theirs.filter(m => m.stats).map(m => {
            const read = overrides[m.pickId]
            const name = formatPokemonName(m.name)
            const id = `speed-read-${m.pickId}`
            const update = (patch: Partial<SpeedOverride>) => setOverride(m.pickId, { ...read!, ...patch })
            return (
              <li key={m.pickId} data-speed-read={m.name} className="space-y-2 py-2">
                <div className="flex items-center justify-between gap-2">
                  <MonLabel mon={m} size="w-6 h-6" wrap className="text-sm font-medium" />
                  <button
                    type="button"
                    className="min-h-11 md:min-h-8 shrink-0 rounded-md border px-3 text-xs font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => setOverride(m.pickId, read ? null : { invest: rules.perStat, nature: 'plus', item: '' })}
                  >
                    {read ? 'Clear read' : 'Set read'}<span className="sr-only"> for {name}</span>
                  </button>
                </div>
                {read && (
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-3">
                    <label htmlFor={`${id}-spe`} className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Speed {rules.unit}
                      <input id={`${id}-spe`} name={`${id}-spe`} type="number" inputMode="numeric" min={0} max={rules.perStat} step={rules.step}
                        className={cn(FIELD, 'tabular-nums')} value={read.invest}
                        onChange={e => update({ invest: Math.max(0, Math.min(rules.perStat, Math.floor(Number(e.target.value)) || 0)) })} />
                    </label>
                    <label htmlFor={`${id}-nature`} className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Nature
                      <select id={`${id}-nature`} name={`${id}-nature`} className={cn(HQ_SELECT, 'w-full')} value={read.nature}
                        onChange={e => update({ nature: e.target.value as SpeedOverride['nature'] })}>
                        <option value="plus">+Spe</option>
                        <option value="neutral">Neutral</option>
                        <option value="minus">-Spe</option>
                      </select>
                    </label>
                    <label htmlFor={`${id}-item`} className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Item
                      <input id={`${id}-item`} name={`${id}-item`} list={listId} className={FIELD} value={read.item} placeholder="Unknown"
                        maxLength={60} onChange={e => update({ item: e.target.value })} />
                    </label>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <datalist id={listId}>{SPEED_ITEMS.map(i => <option key={i} value={i} />)}</datalist>
      </CollapsibleBlock>
    </div>
  )
}

/** Speed facts of the scouted sets in prep. A read you set is never changed unless you press its button. */
function ScoutedSpeed({ theirs, scouted, overrides, setOverride }: {
  theirs: PrepMon[]
  scouted: AppliedSets
  overrides: SpeedOverrides
  setOverride: (pickId: string, next: SpeedOverride | null) => void
}) {
  const hints = theirs.flatMap(mon => {
    const facts = mon.set ? [] : speedFacts(scouted[mon.pickId] ?? {})
    return facts.length ? [{ mon, facts, item: scouted[mon.pickId].item, read: overrides[mon.pickId] }] : []
  })
  if (!hints.length) return null
  return (
    <ul data-speed-hints aria-label="Scouted speed" className="divide-y rounded-lg border border-amber-400 px-3 text-sm">
      {hints.map(({ mon, facts, item, read }) => (
        <li key={mon.pickId} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <MonLabel mon={mon} size="w-6 h-6" wrap className="font-medium" />
          <span className="min-w-0 break-words text-xs">Seen: {facts.join(', ')}</span>
          {read && <span className="text-xs text-muted-foreground">Your read is used.</span>}
          {read && item && facts.includes(item) && toId(read.item) !== toId(item) && (
            <button type="button" className="min-h-11 md:min-h-8 rounded-md border px-3 text-xs font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setOverride(mon.pickId, { ...read, item })}>
              Put {item} in my read<span className="sr-only"> for {formatPokemonName(mon.name)}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

const NONE: AppliedSets = {}

/** Toggles, ladder and your reads, as shown on the Matchup doc and the Speed tiers tab. */
export function SpeedPanel({ mine, theirs, storeKey, teamId, opponentId, scouted = NONE, tintTheirs = false }: {
  mine: PrepMon[]
  theirs: PrepMon[]
  storeKey: string | null
  teamId?: string
  opponentId?: string
  /** Scouted sets put in prep, by their pick id. */
  scouted?: AppliedSets
  tintTheirs?: boolean
}) {
  const [opts, setOpts, speedSync] = usePrepState<SpeedOptions>(storeKey && `${storeKey}:speed`, {})
  const { overrides, setOverride, sync: readSync } = useSpeedOverrides(storeKey, teamId, opponentId)
  const rows = useSpeedRows(mine, theirs, opts, overrides, scouted)
  return (
    <div className="space-y-3">
      <PrepSyncStatus sync={speedSync} label="Speed settings" />
      <SpeedToggles opts={opts} setOpts={setOpts} />
      {opts.trickRoom && <p role="status" className="text-xs text-muted-foreground">Trick Room: slowest moves first.</p>}
      <ScoutedSpeed theirs={theirs} scouted={scouted} overrides={overrides} setOverride={setOverride} />
      <SpeedLadder rows={rows} mine={mine} theirs={theirs} tintTheirs={tintTheirs} />
      {teamId && opponentId && (
        <>
          <SpeedReads theirs={theirs} overrides={overrides} setOverride={setOverride} />
          {(readSync.status === 'error' || readSync.status === 'conflict') && <PrepSyncStatus sync={readSync} label="Speed reads" />}
        </>
      )}
    </div>
  )
}

/** View 3: both teams in one speed list. Your sets use their real spread; your reads replace their benchmarks. */
export function PrepSpeedTab({ mine, theirs, storageKey, teamId, opponentId }: { mine: PrepMon[]; theirs: PrepMon[]; storageKey: string | null; teamId?: string; opponentId?: string }) {
  const { hints } = usePrepRules()
  const { applied } = useScoutingBook(storageKey, teamId, opponentId).book
  return (
    <HQCard className="space-y-3">
      <SectionHeader icon={Gauge} as="h3" title="Speed tiers" hint={hints.speed} />
      <SpeedPanel mine={mine} theirs={theirs} storeKey={storageKey} teamId={teamId} opponentId={opponentId} scouted={applied} />
    </HQCard>
  )
}
