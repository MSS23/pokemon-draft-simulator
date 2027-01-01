'use client'

import { useMemo, useRef, useState } from 'react'
import { ClipboardCopy, ClipboardPaste, Hammer, Star, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  CollapsibleBlock, EmptyState, HQ_SELECT, HQCard, LoadingLine, MonChip, MoveChip, SectionHeader, StatusPill,
} from '@/components/team-hq/ui'
import { SpreadConverter } from './SpreadConverter'
import { PinnedCalcs } from './PinnedCalcs'
import { SwitchTeamPanel } from './SwitchTeamPanel'
import type { TrainerState } from './TrainerForm'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { usePrepLeagueRules } from '@/components/prep/LeagueRulesContext'
import { nameListed } from '@/lib/league-rules/names'
import { setViolations } from '@/lib/league-rules/legality'
import { expandHiddenPower } from '@/lib/prep/flags'
import { STAT_RULES, type StatSystem } from '@/lib/prep/format-rules'
import { computeStat, investedTotal, spreadError, toEvs, NATURE_NAMES, natureMod, TERA_TYPES } from '@/lib/prep/stats'
import {
  defaultBuildSet, exportTeamPaste, importTeamPaste, itemNames, MAX_BRING, MAX_CHOSEN, natureLabel, STAT_KEYS, STAT_LABEL,
  setWarnings, toggleBring4, toggleChosen, validateSet, type BuildSet, type BuildState, type ImportResult,
} from '@/lib/prep/team-builder'
import { parsePokePaste, type PokemonSet } from '@/lib/pokepaste-parser'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

interface Props {
  /** My drafted Pokemon (catalogue data; their own pasted sets are ignored here). */
  roster: PrepMon[]
  data: PrepData | null
  prepError?: Error | null
  build: BuildState
  onTeamImport?: (sets: PokemonSet[]) => ImportResult
  setBuild: (fn: (prev: BuildState) => BuildState) => void
  /** My team's name, printed on the team sheet. */
  teamName?: string
  /** Damage calcs pinned to one of my Pokemon in this matchup. */
  pinsOf?: (pickId: string) => string[]
  /** My details for the printable team sheet. */
  trainer: TrainerState
}

const INPUT = 'h-11 md:h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring'

/** Opens one Pokemon's set editor, which sits below the whole roster and starts closed on phones, and goes to it. */
function openEditor(mon: PrepMon) {
  const editor = document.getElementById(editorId(mon))
  const toggle = editor?.querySelector<HTMLButtonElement>('button[aria-expanded]')
  if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click()
  toggle?.focus({ preventScroll: true })
  editor?.scrollIntoView({ block: 'start' })
}
const editorId = (mon: PrepMon) => `build-editor-${mon.pickId}`

/** The Build tab: choose up to 6 to bring (star a likely 4), set each one up, import / export a Showdown paste. */
export function PrepBuildTab({ roster, data, prepError, build, setBuild, onTeamImport, teamName = '', pinsOf, trainer }: Props) {
  const rules = usePrepRules()
  const items = useMemo(() => itemNames(rules), [rules])
  const [notice, setNotice] = useState<string | null>(null)
  const itemListId = 'prep-build-items' // one Build tab per page; a useId value (with colons) breaks happy-dom's list lookup
  const chosen = build.chosen.map(id => roster.find(m => m.pickId === id)).filter((m): m is PrepMon => !!m)

  const apply = (r: { state: BuildState; error?: string }) => { setNotice(r.error ?? null); if (!r.error) setBuild(() => r.state) }
  const setSet = (mon: PrepMon, fn: (s: BuildSet) => BuildSet) =>
    setBuild(b => ({ ...b, sets: { ...b.sets, [mon.pickId]: fn(b.sets[mon.pickId] ?? defaultBuildSet(mon)) } }))

  if (!roster.length) return <EmptyState icon={Users} text="Your team has no drafted Pokémon yet." />

  return (
    <div data-build-tab className="space-y-4">
      <HQCard className="space-y-3">
        <SectionHeader
          icon={Users}
          title="Who you bring"
          hint={`Choose up to ${MAX_CHOSEN}, then star your likely ${MAX_BRING}. Edits update Damage and Game Notes.`}
          action={<span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{build.chosen.length}/{MAX_CHOSEN} chosen · {build.bring4.length}/{MAX_BRING} likely</span>}
        />
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {roster.map(m => {
            const on = build.chosen.includes(m.pickId)
            const starred = build.bring4.includes(m.pickId)
            const name = formatPokemonName(m.name)
            return (
              <li key={m.pickId} className={cn('flex min-w-0 items-center gap-1 rounded-lg border', on ? 'border-primary bg-primary/10 ring-1 ring-primary/30' : 'bg-background')}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`Bring ${name}`}
                  onClick={() => apply(toggleChosen(build, m.pickId))}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <MonChip id={m.pokemonId} name={m.name} className="border-0 bg-transparent px-0" />
                  <span className={cn('ml-auto shrink-0 text-xs', on ? 'font-semibold text-primary' : 'text-muted-foreground', on && 'max-md:sr-only')}>{on ? 'Bringing' : 'Bench'}</span>
                </button>
                {on && (
                  <button type="button" aria-label={`Edit set: ${name}`} onClick={() => openEditor(m)}
                    className="min-h-11 shrink-0 rounded-md px-2 text-xs font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden">
                    Edit set
                  </button>
                )}
                <button
                  type="button"
                  aria-pressed={starred}
                  aria-label={`Likely bring: ${name}`}
                  disabled={!on}
                  onClick={() => apply(toggleBring4(build, m.pickId))}
                  className="inline-flex h-11 w-11 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Star className={cn('h-4 w-4', starred && 'fill-amber-400 text-amber-500')} aria-hidden />
                </button>
              </li>
            )
          })}
        </ul>
        {notice && <p role="alert" className="text-sm text-destructive">{notice}</p>}
      </HQCard>

      {chosen.length === 0 ? (
        <EmptyState icon={Hammer} text="Choose who you bring to set them up." hint={`Each one gets item, ability, nature, ${rules.statName}${rules.tera ? ', Tera Type' : ''} and moves.`} />
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
          {chosen.map(m => (
            <SetEditor
              key={m.pickId}
              mon={m}
              set={build.sets[m.pickId] ?? defaultBuildSet(m)}
              starred={build.bring4.includes(m.pickId)}
              data={data}
              prepError={prepError}
              itemListId={itemListId}
              pins={pinsOf?.(m.pickId) ?? []}
              onChange={fn => setSet(m, fn)}
            />
          ))}
        </ul>
      )}
      <PastePanel roster={roster} data={data} build={build} setBuild={setBuild} onTeamImport={onTeamImport} />
      <SwitchTeamPanel build={build} setBuild={setBuild} roster={roster} data={data} teamName={teamName} trainer={trainer} />
      <datalist id={itemListId}>{items.map(i => <option key={i} value={i} />)}</datalist>
    </div>
  )
}

function SetEditor({ mon, set, starred, data, prepError, itemListId, pins, onChange }: {
  mon: PrepMon
  set: BuildSet
  starred: boolean
  data: PrepData | null
  prepError?: Error | null
  itemListId: string
  pins: string[]
  onChange: (fn: (s: BuildSet) => BuildSet) => void
}) {
  const rules = usePrepRules()
  const league = usePrepLeagueRules()
  const used = investedTotal(set.invest)
  const errors = [...validateSet(set, mon, data, rules), ...setViolations(league.rules, {
    species: mon.name, ability: set.ability, item: set.item,
    moves: set.moves.map(id => data?.moves[id]?.name ?? id), teraType: rules.tera ? set.tera : undefined,
  }, nameListed(league.captainNames, mon.name))]
  const warnings = setWarnings(set, mon, data)
  const nature = set.nature ?? 'Serious'
  const pool = data?.learnsets[mon.name]?.moves
  const poolSorted = pool ? expandHiddenPower(pool, data!).filter(id => data!.moves[id]).sort((a, b) => data!.moves[a].name.localeCompare(data!.moves[b].name)) : []
  const setInvest = (stat: typeof STAT_KEYS[number], raw: string) => {
    const v = Math.max(0, Math.min(rules.perStat, Math.floor(Number(raw)) || 0))
    onChange(s => ({ ...s, invest: { ...s.invest, [stat]: v }, original: undefined }))
  }
  const setMove = (slot: number, id: string) => onChange(s => {
    const next = [...s.moves]
    next[slot] = id
    return { ...s, moves: next.filter(Boolean) }
  })
  const abilities = [...new Set([...mon.abilities, set.ability])].filter(Boolean)
  const name = formatPokemonName(mon.name)
  const field = (key: string) => ({ id: `build-${mon.pickId}-${key}`, name: `build-${key}` })

  return (
    <HQCard as="li" id={editorId(mon)} data-set-editor={mon.name} className="min-w-0 scroll-mt-32">
      <CollapsibleBlock
        defaultOpenDesktop
        headingLevel="h3"
        title={<span className="flex flex-wrap items-center gap-2"><MonChip id={mon.pokemonId} name={mon.name} />{starred && <StatusPill tone="warn">Likely 4</StatusPill>}</span>}
        summary={errors[0] ?? warnings[0] ?? `${set.ability || 'No ability'} · ${nature} · ${rules.tera && set.tera ? `Tera ${set.tera} · ` : ''}${used}/${rules.total} ${rules.units} · ${set.moves.length}/4 moves`}
        badge={errors.length || warnings.length ? (
          <span className="flex shrink-0 flex-wrap justify-end gap-1">
            {errors.length > 0 && <StatusPill tone="bad">{errors.length} to fix</StatusPill>}
            {warnings.length > 0 && <StatusPill tone="warn">{warnings.length} to check</StatusPill>}
          </span>
        ) : undefined}
        bodyClassName="space-y-3"
      >
        <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-2', rules.tera ? 'sm:grid-cols-2' : 'sm:grid-cols-3')}>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Item
            <input {...field('item')} className={INPUT} list={itemListId} value={set.item} placeholder="None" onChange={e => onChange(s => ({ ...s, item: e.target.value }))} />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Ability
            <select {...field('ability')} className={cn(HQ_SELECT, 'w-full')} value={set.ability} onChange={e => onChange(s => ({ ...s, ability: e.target.value }))}>
              {!abilities.length && <option value="">Unknown</option>}
              {abilities.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Nature
            <select {...field('nature')} className={cn(HQ_SELECT, 'w-full')} value={nature} onChange={e => onChange(s => ({ ...s, nature: e.target.value }))}>
              {NATURE_NAMES.map(n => <option key={n} value={n}>{natureLabel(n)}</option>)}
            </select>
          </label>
          {rules.tera && (
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Tera Type
              <select {...field('tera')} className={cn(HQ_SELECT, 'w-full')} value={set.tera ?? ''} onChange={e => onChange(s => ({ ...s, tera: e.target.value || undefined }))}>
                <option value="">Not chosen</option>
                {TERA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          )}
        </div>

        <details className="rounded-lg border px-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Edit {rules.statName}
            <span data-invest-total className={cn('ml-2 text-xs tabular-nums text-muted-foreground', used > rules.total && 'font-semibold text-destructive')}>{used}/{rules.total}</span>
          </summary>
          <fieldset className="min-w-0 space-y-1 pb-3">
            <legend className="text-xs text-muted-foreground">{rules.statName} (0-{rules.perStat} each)</legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {STAT_KEYS.map(k => (
                <label key={k} className="flex min-w-0 flex-col items-center gap-0.5 text-xs">
                  <span className="text-muted-foreground">{STAT_LABEL[k]}</span>
                  <input
                    {...field(k)} type="number" min={0} max={rules.perStat} step={rules.step} inputMode="numeric"
                    aria-label={`${name} ${STAT_LABEL[k]} ${rules.statName}`}
                    value={set.invest[k] ?? 0}
                    onChange={e => setInvest(k, e.target.value)}
                    className={cn(INPUT, 'px-0.5 text-center tabular-nums')}
                  />
                  <span className={cn('text-sm font-bold tabular-nums', k === 'spe' && 'text-amber-700 dark:text-amber-400')}>
                    {mon.stats ? computeStat(rules, k, mon.stats[k], set.invest[k] ?? 0, natureMod(nature, k)) : '–'}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </details>
        <SpreadConverter key={rules.statSystem} initial={set.invest} unit={rules.statSystem} formatUnit={rules.statSystem}
          onApply={invest => onChange(s => ({ ...s, invest, original: undefined }))} />

        <div className="min-w-0 space-y-2">
          <p className="text-xs text-muted-foreground">Moves</p>
          {prepError ? <p className="text-sm text-destructive">Movepools could not load: {prepError.message}</p>
            : !data ? <LoadingLine text="Loading movepools…" />
              : !pool ? <EmptyState text="No movepool data for this Pokémon." />
                : (
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
                    {[0, 1, 2, 3].map(slot => (
                      <select
                        key={slot}
                        {...field(`move-${slot + 1}`)}
                        aria-label={`${name} move ${slot + 1}`}
                        className={cn(HQ_SELECT, 'w-full min-w-0')}
                        value={set.moves[slot] ?? ''}
                        disabled={slot > set.moves.length}
                        onChange={e => setMove(slot, e.target.value)}
                      >
                        <option value="">{slot > set.moves.length ? 'Pick the one above first' : 'No move'}</option>
                        {set.moves[slot] && !poolSorted.includes(set.moves[slot]) && <option value={set.moves[slot]}>{data.moves[set.moves[slot]]?.name ?? set.moves[slot]}</option>}
                        {poolSorted.map(id => (
                          <option key={id} value={id} disabled={set.moves.includes(id) && set.moves[slot] !== id}>{data.moves[id].name}</option>
                        ))}
                      </select>
                    ))}
                  </div>
                )}
          {data && set.moves.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {set.moves.map(id => <MoveChip key={id} name={data.moves[id]?.name ?? id} type={data.moves[id]?.type} />)}
            </div>
          )}
        </div>

        {errors.length > 0 && (
          <div data-set-errors className="text-sm text-destructive">
            <p className="font-semibold">To fix{used > rules.total ? ' (Damage and Speed use zero investment until fixed)' : ''}:</p>
            <ul className="list-disc space-y-0.5 pl-5">{errors.map(e => <li key={e} className="break-words">{e}</li>)}</ul>
          </div>
        )}
        {warnings.length > 0 && (
          <div data-set-warnings role="note" className="text-sm text-amber-800 dark:text-amber-300">
            <p className="font-semibold">To check:</p>
            <ul className="list-disc space-y-0.5 pl-5">{warnings.map(w => <li key={w} className="break-words">{w}</li>)}</ul>
          </div>
        )}
      </CollapsibleBlock>
      <PinnedCalcs lines={pins} />
    </HQCard>
  )
}

function PastePanel({ roster, data, build, setBuild, onTeamImport }: Pick<Props, 'roster' | 'data' | 'build' | 'setBuild' | 'onTeamImport'>) {
  const rules = usePrepRules()
  const [text, setText] = useState('')
  const [result, setResult] = useState<ImportResult | null>(null)
  const [copyMsg, setCopyMsg] = useState<string | null>(null)
  const exportRef = useRef<HTMLTextAreaElement>(null)
  const [output, setOutput] = useState<StatSystem>(rules.statSystem)
  const exportUnit = rules.statSystem === 'ev' ? 'ev' : output
  const overBudget = build.chosen.some(id => {
    const invest = build.sets[id]?.invest ?? {}
    return !!spreadError(STAT_RULES.ev, toEvs(rules, invest))
  })
  const exported = exportTeamPaste(build, roster, data, rules, exportUnit)

  const runImport = () => {
    const r = onTeamImport ? onTeamImport(parsePokePaste(text)) : importTeamPaste(text, roster, build, rules)
    setResult(r)
    if (!onTeamImport && r.imported.length) setBuild(() => r.state)
  }
  const copy = () => {
    const fallback = () => { exportRef.current?.select(); setCopyMsg('Copy did not work here: the text is selected below, copy it yourself.') }
    if (!navigator.clipboard?.writeText) return fallback()
    navigator.clipboard.writeText(exported).then(() => setCopyMsg('Copied.'), fallback)
  }

  return (
    <HQCard className="space-y-1">
      <CollapsibleBlock title="Import paste" icon={ClipboardPaste} headingLevel="h3" summary="Paste a Showdown or PokePaste team to fill your sets." bodyClassName="space-y-2 pb-2">
        <label className="block text-xs text-muted-foreground">Showdown team
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            rows={8}
            placeholder={`Incineroar @ Sitrus Berry\nAbility: Intimidate\n${rules.tera ? 'Tera Type: Ghost\n' : ''}EVs: 252 HP / 252 Spe\nCareful Nature\n- Fake Out`}
            className="mt-1 w-full min-w-0 rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </label>
        <p className="text-xs text-muted-foreground">{rules.hints.import} Use “SPs” for explicit Stat Points.</p>
        <Button type="button" size="sm" className="h-11 md:h-8" disabled={!text.trim()} onClick={runImport}>Import</Button>
        {result && (
          <div role="status" className="space-y-1 text-sm">
            <p>{result.imported.length ? `Imported ${result.imported.length}: ${result.imported.map(i => formatPokemonName(i.name)).join(', ')}.` : 'Nothing imported.'}</p>
            {result.imported.filter(i => i.note).map(i => <p key={i.pickId} className="text-xs text-muted-foreground">{formatPokemonName(i.name)}: {i.note}.</p>)}
            {result.skipped.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-amber-800 dark:text-amber-300">
                {result.skipped.map((s, i) => <li key={`${s.name}-${i}`} className="break-words">Skipped {s.name}: {s.reason}.</li>)}
              </ul>
            )}
          </div>
        )}
      </CollapsibleBlock>
      <div className="border-t pt-1">
        <CollapsibleBlock title="Export paste" icon={ClipboardCopy} headingLevel="h3" summary={rules.statSystem === 'sp' ? 'Copy your team with Stat Points or Showdown EVs.' : `Showdown text for the Pokémon you bring (${rules.hints.export}).`} bodyClassName="space-y-2 pb-2">
          {exported ? (
            <>
              {rules.statSystem === 'sp' && (
                <div role="group" aria-label="Export units" className="flex flex-wrap gap-2">
                  {(['sp', 'ev'] as const).map(unit => (
                    <Button key={unit} type="button" size="sm" className="h-11 md:h-8" aria-pressed={output === unit}
                      variant={output === unit ? 'default' : 'outline'} onClick={() => { setOutput(unit); setCopyMsg(null) }}>
                      {unit === 'sp' ? 'Stat Points' : 'Showdown EVs'}
                    </Button>
                  ))}
                </div>
              )}
              {overBudget && exportUnit === 'ev' && (
                <p role="alert" className="text-sm text-destructive">
                  A spread exceeds the EV limits. {rules.statSystem === 'sp' ? 'Use Stat Points to keep the original spread or adjust it in the converter.' : 'Adjust it before copying.'}
                </p>
              )}
              <textarea ref={exportRef} readOnly value={exported} rows={8} aria-label="Exported team"
                className="w-full min-w-0 rounded-md border border-input bg-muted/40 p-2 font-mono text-xs text-foreground" />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" className="h-11 md:h-8" disabled={overBudget && exportUnit === 'ev'} onClick={copy}>Copy to clipboard</Button>
                {copyMsg && <span role="status" className="text-xs text-muted-foreground">{copyMsg}</span>}
              </div>
            </>
          ) : <EmptyState text="Choose who you bring first." />}
        </CollapsibleBlock>
      </div>
    </HQCard>
  )
}
