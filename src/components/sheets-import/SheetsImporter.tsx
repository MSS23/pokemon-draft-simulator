'use client'

import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, Check, ClipboardPaste, FileUp, Link2, Loader2, Sheet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { HQCard, HQ_SELECT, SectionHeader, StatusPill } from '@/components/team-hq/ui'
import { cn } from '@/lib/utils'
import { friendlyError } from '@/lib/friendly-error'
import { readCSVFile, validateCSVFile } from '@/lib/csv-parser'
import { loadPokemonNameIndex } from '@/lib/pokemon-api'
import { formatPokemonName } from '@/utils/pokemon'
import {
  LAYOUT_KINDS, LAYOUT_LABELS, columnLetter, detectLayout, headerRow, layoutFor, parseTable, tableWidth,
  type LayoutKind, type SheetLayout, type TableRow,
} from '@/lib/sheets-import/layout'
import {
  buildPoolPreview, buildRosterPreview, matchCoachesToTeams, poolFromPreview, rostersFromPreview,
  type Fixes, type ImportedPool, type NameIndex, type PreviewRow, type RowStatus, type TeamLike,
} from '@/lib/sheets-import/preview'
import type { RosterPlan } from '@/lib/sheets-import/roster-plan'

export type SheetsImporterProps =
  | { purpose: 'pool'; onApply: (pool: ImportedPool) => void }
  | { purpose: 'rosters'; draftId: string }

type Source = 'url' | 'paste' | 'file'
const MAX_TEXT = 2 * 1024 * 1024
const PAGE = 40
const NO_FIXES: Fixes = {}

const STATUS: Record<RowStatus, { tone: 'good' | 'warn' | 'bad' | 'neutral'; text: string }> = {
  ok: { tone: 'good', text: 'Ready' },
  unknown: { tone: 'bad', text: 'Unknown' },
  invalid: { tone: 'bad', text: 'No points' },
  duplicate: { tone: 'neutral', text: 'Duplicate' },
  conflict: { tone: 'warn', text: 'On 2 rosters' },
  banned: { tone: 'neutral', text: 'Banned' },
  skipped: { tone: 'neutral', text: 'Skipped' },
}

const needsFix = (r: PreviewRow) => r.status === 'unknown' || r.status === 'invalid'

/**
 * Google Sheets / CSV importer: a public sheet link, pasted cells or a file,
 * a detected column layout with overrides, a live per-row preview and one
 * Apply. Pool: hands the resolved pool to create-draft in the CSV upload's
 * shape. Rosters: previews the server plan (dry run), then applies it.
 */
export function SheetsImporter(props: SheetsImporterProps) {
  const { purpose } = props
  const idp = `sheets-${purpose}`
  const fileRef = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<Source>('url')
  const [url, setUrl] = useState('')
  const [pasted, setPasted] = useState('')
  const [loaded, setLoaded] = useState<{ text: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [index, setIndex] = useState<NameIndex | null>(null)
  const [onlyIssues, setOnlyIssues] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [context, setContext] = useState<{ teams: TeamLike[]; budgetPerTeam: number; status: string } | null>(null)
  const [teamFor, setTeamFor] = useState<Record<string, string>>({})
  const [plan, setPlan] = useState<{ key: string; plan: RosterPlan } | null>(null)

  const deferredPaste = useDeferredValue(pasted)
  const text = source === 'paste' ? deferredPaste : loaded?.text ?? ''
  const table = useMemo(() => (text.trim() ? parseTable(text) : []), [text])
  const detected = useMemo(() => (table.length ? detectLayout(table, purpose) : null), [table, purpose])
  const fallback = useMemo(() => (table.length ? layoutFor(table, LAYOUT_KINDS[purpose][0]) : null), [table, purpose])

  // Overrides and fixes belong to the table they were made on.
  const [override, setOverride] = useState<{ table: TableRow[]; layout: SheetLayout } | null>(null)
  const [fixState, setFixState] = useState<{ table: TableRow[]; fixes: Fixes }>({ table: [], fixes: {} })
  const layout = override?.table === table ? override.layout : detected ?? fallback
  const fixes = fixState.table === table ? fixState.fixes : NO_FIXES
  const setLayout = (next: SheetLayout) => setOverride({ table, layout: next })
  const setFix = (cell: string, value: string | null) => {
    const next = { ...fixes }
    if (value === null) delete next[cell]
    else next[cell] = value
    setFixState({ table, fixes: next })
  }

  useEffect(() => {
    if (!table.length || index) return
    loadPokemonNameIndex().then(setIndex).catch(err => setError(friendlyError(err, 'Could not load the Pokémon list. Reload the page and try again.')))
  }, [table.length, index])

  const draftId = props.purpose === 'rosters' ? props.draftId : null
  useEffect(() => {
    if (!draftId) return
    fetch(`/api/draft/${draftId}/import-rosters`)
      .then(async res => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error ?? 'Could not load the league teams.')
        setContext(data)
      })
      .catch(err => setError(friendlyError(err, 'Could not load the league teams.')))
  }, [draftId])

  const preview = useMemo(() => {
    if (!index || !layout) return null
    return purpose === 'pool'
      ? buildPoolPreview(table, layout, index, fixes)
      : buildRosterPreview(table, layout, index, { fixes, budget: context?.budgetPerTeam })
  }, [index, layout, table, fixes, purpose, context?.budgetPerTeam])

  const pool = useMemo(() => (purpose === 'pool' && preview ? poolFromPreview(preview) : null), [purpose, preview])
  const rosters = useMemo(() => (purpose === 'rosters' && preview ? rostersFromPreview(preview) : []), [purpose, preview])
  const autoTeams = useMemo(() => matchCoachesToTeams(rosters.map(r => r.coach), context?.teams ?? []), [rosters, context])
  const teamOf = (coach: string) => teamFor[coach] ?? autoTeams[coach] ?? ''
  const payload = rosters.flatMap(r => (teamOf(r.coach) ? [{ teamId: teamOf(r.coach), pokemon: r.pokemon }] : []))
  const payloadKey = JSON.stringify(payload)
  const currentPlan = plan?.key === payloadKey ? plan.plan : null

  const toFix = preview?.rows.filter(needsFix) ?? []
  const counts = preview && {
    ready: preview.rows.filter(r => r.status === 'ok').length,
    leftOut: preview.rows.filter(r => ['duplicate', 'conflict', 'banned', 'skipped'].includes(r.status)).length,
  }
  const visibleRows = (preview?.rows ?? []).filter(r => !onlyIssues || r.status !== 'ok' || r.warnings.length > 0)
  const shownRows = showAll ? visibleRows : visibleRows.slice(0, PAGE)

  const load = (next: { text: string; name: string }) => {
    if (next.text.length > MAX_TEXT) {
      setError('That sheet is larger than 2 MB. Import one tab at a time.')
      return
    }
    setLoaded(next)
    setDone(null)
    setPlan(null)
  }

  const loadUrl = async () => {
    if (!url.trim()) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/sheets?url=${encodeURIComponent(url.trim())}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok || typeof data.csv !== 'string') throw new Error(data.error ?? 'Could not load that sheet.')
      load({ text: data.csv, name: 'Google Sheet' })
    } catch (err) {
      setError(friendlyError(err, 'Could not load that sheet. Check the link, or paste the cells instead.'))
    } finally {
      setBusy(false)
    }
  }

  const loadFile = async (file: File | undefined) => {
    if (!file) return
    const valid = validateCSVFile(file)
    if (!valid.valid) {
      setError(valid.error ?? 'That file cannot be read.')
      return
    }
    setError(null)
    try {
      load({ text: await readCSVFile(file), name: file.name })
    } catch (err) {
      setError(friendlyError(err, 'Could not read that file.'))
    }
  }

  const skipAll = () => {
    const next = { ...fixes }
    for (const r of toFix) next[r.cell] = ''
    setFixState({ table, fixes: next })
  }

  const applyPool = () => {
    if (props.purpose !== 'pool' || !pool) return
    props.onApply(pool)
    setDone(`Pool applied: ${pool.stats.totalPokemon} Pokémon.`)
  }

  const sendRosters = async (dryRun: boolean) => {
    if (!draftId) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/draft/${draftId}/import-rosters`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun, rosters: payload }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not import the rosters.')
      const result = data.plan as RosterPlan
      if (dryRun) {
        setPlan({ key: payloadKey, plan: result })
      } else {
        setPlan(null)
        setDone(`Imported ${result.inserts.length} picks and updated ${result.budgets.length} budgets. Applying again changes nothing.`)
      }
    } catch (err) {
      setError(friendlyError(err, 'Could not import the rosters.'))
    } finally {
      setBusy(false)
    }
  }

  const teamName = (id: string) => context?.teams.find(t => t.id === id)?.name ?? 'team'
  const notFinished = purpose === 'rosters' && context && context.status !== 'completed'

  const body = (
    <div className="space-y-3">
      <div className="flex gap-1 rounded-md bg-muted p-0.5" role="group" aria-label="Import from">
        {([['url', 'Sheets link', Link2], ['paste', 'Paste cells', ClipboardPaste], ['file', 'File', FileUp]] as const).map(([key, text, IconC]) => (
          <button
            key={key}
            type="button"
            aria-pressed={source === key}
            onClick={() => { setSource(key); setError(null) }}
            className={cn('flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded text-xs transition-colors',
              source === key ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground')}
          >
            <IconC className="h-3.5 w-3.5" aria-hidden />
            {text}
          </button>
        ))}
      </div>

      {source === 'url' && (
        <div className="space-y-1.5">
          <label htmlFor={`${idp}-url`} className="text-xs font-medium">Public Google Sheets link (the tab you want open)</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={`${idp}-url`}
              name={`${idp}-url`}
              type="url"
              inputMode="url"
              placeholder="https://docs.google.com/spreadsheets/d/…"
              value={url}
              onChange={e => setUrl(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void loadUrl() } }}
              className="min-h-11 min-w-0 bg-background"
              disabled={busy}
            />
            <Button type="button" onClick={loadUrl} disabled={busy || !url.trim()} className="min-h-11 shrink-0">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : 'Load sheet'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Share → Anyone with the link can view. Private sheet? Paste the cells instead.</p>
        </div>
      )}

      {source === 'paste' && (
        <div className="space-y-1.5">
          <label htmlFor={`${idp}-paste`} className="text-xs font-medium">Paste cells copied from Google Sheets or Excel (or CSV text)</label>
          <Textarea
            id={`${idp}-paste`}
            name={`${idp}-paste`}
            rows={5}
            value={pasted}
            onChange={e => { setPasted(e.target.value); setDone(null); setPlan(null) }}
            placeholder={purpose === 'pool' ? 'Banned\tTera Banned\t30 Points\t29 Points…' : 'Coach\tPokémon\tPts'}
            className="font-mono text-xs"
          />
        </div>
      )}

      {source === 'file' && (
        <div>
          <input
            ref={fileRef}
            id={`${idp}-file`}
            name={`${idp}-file`}
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values"
            className="hidden"
            onChange={e => void loadFile(e.target.files?.[0])}
          />
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => fileRef.current?.click()}>
            <FileUp className="mr-2 h-4 w-4" aria-hidden />
            {loaded && source === 'file' ? `Loaded ${loaded.name}. Choose another` : 'Choose a .csv, .tsv or .txt file'}
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{error}
        </p>
      )}

      {table.length > 0 && layout && (
        <Mapping idp={idp} purpose={purpose} table={table} layout={layout} detected={!!detected} onChange={setLayout} />
      )}

      {table.length > 0 && !index && !error && (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading Pokémon names…</p>
      )}

      {preview && counts && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs" aria-live="polite">
            <StatusPill tone="good">{counts.ready} ready</StatusPill>
            {toFix.length > 0 && <StatusPill tone="bad">{toFix.length} to fix</StatusPill>}
            {counts.leftOut > 0 && <StatusPill tone="neutral">{counts.leftOut} left out</StatusPill>}
            {preview.issues.length > 0 && <StatusPill tone="warn">{preview.issues.length} {preview.issues.length === 1 ? 'warning' : 'warnings'}</StatusPill>}
            {pool && pool.teraBanned.length > 0 && <StatusPill tone="neutral">{pool.teraBanned.length} Tera banned</StatusPill>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-h-11 items-center gap-2 text-xs">
              <input id={`${idp}-only-issues`} name={`${idp}-only-issues`} type="checkbox" checked={onlyIssues} onChange={e => setOnlyIssues(e.target.checked)} className="h-4 w-4" />
              Only rows that need a look
            </label>
            {toFix.length > 0 && (
              <Button type="button" size="sm" variant="outline" className="min-h-11 sm:min-h-9" onClick={skipAll}>Skip all {toFix.length} unfixed</Button>
            )}
          </div>

          <ul className="divide-y rounded-md border" aria-label="Import preview">
            {shownRows.map(row => (
              <PreviewItem key={row.cell} row={row} fixed={row.cell in fixes} purpose={purpose} onFix={value => setFix(row.cell, value)} />
            ))}
            {shownRows.length === 0 && <li className="p-3 text-sm text-muted-foreground">No rows to show.</li>}
          </ul>
          {visibleRows.length > shownRows.length && (
            <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => setShowAll(true)}>Show all {visibleRows.length} rows</Button>
          )}

          {preview.issues.length > 0 && (
            <details className="rounded-md border p-2 text-xs">
              <summary className="flex min-h-11 cursor-pointer items-center font-medium">All warnings ({preview.issues.length})</summary>
              <ul className="mt-1 space-y-0.5">
                {preview.issues.map((issue, i) => <li key={i}>Row {issue.rowNumber}: {issue.text}</li>)}
              </ul>
            </details>
          )}

          {purpose === 'rosters' && context && rosters.length > 0 && (
            <fieldset className="space-y-2 rounded-md border p-2">
              <legend className="px-1 text-xs font-semibold">Which league team is each coach?</legend>
              {rosters.map((r, i) => (
                <div key={r.coach} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <label htmlFor={`${idp}-team-${i}`} className="text-sm">{r.coach} <span className="text-muted-foreground">({r.pokemon.length})</span></label>
                  <select
                    id={`${idp}-team-${i}`}
                    name={`${idp}-team-${i}`}
                    className={cn(HQ_SELECT, 'w-full sm:w-64')}
                    value={teamOf(r.coach)}
                    onChange={e => setTeamFor({ ...teamFor, [r.coach]: e.target.value })}
                  >
                    <option value="">Skip this coach</option>
                    {context.teams.map(t => <option key={t.id} value={t.id}>{t.name}{t.coachDisplayName ? ` (${t.coachDisplayName})` : ''}</option>)}
                  </select>
                </div>
              ))}
            </fieldset>
          )}

          {currentPlan && (
            <div className="space-y-1.5 rounded-md border border-primary/40 bg-primary/5 p-2 text-sm" aria-live="polite">
              <p className="font-semibold">Apply will add {currentPlan.inserts.length} picks.</p>
              {payload.map(r => {
                const adds = currentPlan.inserts.filter(i => i.team_id === r.teamId)
                return adds.length > 0 && (
                  <p key={r.teamId} className="text-xs"><span className="font-medium">{teamName(r.teamId)}:</span> {adds.map(a => formatPokemonName(a.pokemon_name)).join(', ')}</p>
                )
              })}
              {currentPlan.alreadyOnTeam.length > 0 && <p className="text-xs text-muted-foreground">{currentPlan.alreadyOnTeam.length} already on their team, left as they are.</p>}
              {currentPlan.conflicts.map(c => (
                <p key={`${c.teamId}-${c.pokemonId}`} className="text-xs text-destructive">{formatPokemonName(c.pokemonName)} is already on {c.ownerTeamName}, so it is not added to {teamName(c.teamId)}.</p>
              ))}
              {currentPlan.budgets.map(b => (
                <p key={b.teamId} className="text-xs">{b.teamName}: {b.before ?? '?'} → {b.after} points left</p>
              ))}
              <p className="text-xs text-muted-foreground">Picks are never removed or moved between teams.</p>
            </div>
          )}

          {done && <p role="status" className="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400"><Check className="h-4 w-4" aria-hidden />{done}</p>}
          {notFinished && <p className="text-sm text-muted-foreground">Rosters can be imported once the draft is finished.</p>}
          {toFix.length > 0 && <p className="text-xs text-muted-foreground">Fix or skip the {toFix.length} highlighted rows before applying.</p>}

          <div className="flex flex-wrap gap-2">
            {purpose === 'pool' ? (
              <Button type="button" className="min-h-11" disabled={!pool || toFix.length > 0} onClick={applyPool}>
                Apply: use these {pool?.stats.totalPokemon ?? 0} Pokémon
              </Button>
            ) : currentPlan ? (
              <Button type="button" className="min-h-11" disabled={busy || toFix.length > 0 || !!notFinished} onClick={() => sendRosters(false)}>
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}
                Apply import
              </Button>
            ) : (
              <Button type="button" className="min-h-11" disabled={busy || payload.length === 0 || toFix.length > 0 || !!notFinished} onClick={() => sendRosters(true)}>
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}
                Review changes
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )

  if (purpose === 'pool') return body
  return (
    <HQCard>
      <SectionHeader icon={Sheet} title="Import rosters from Google Sheets" hint="Draft results as a grid (Pts. / Pokémon per coach) or a table (coach, Pokémon). Nothing changes until you apply." />
      <div className="mt-3">{body}</div>
    </HQCard>
  )
}

function PreviewItem({ row, fixed, purpose, onFix }: { row: PreviewRow; fixed: boolean; purpose: 'pool' | 'rosters'; onFix: (value: string | null) => void }) {
  const status = STATUS[row.status]
  return (
    <li className={cn('flex flex-col gap-1 p-2 text-sm', needsFix(row) && 'bg-red-50/60 dark:bg-red-950/20')}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="w-14 shrink-0 text-xs tabular-nums text-muted-foreground">Row {row.rowNumber}</span>
        {row.resolved ? (
          <span className="flex min-w-0 items-center gap-1">
            <PokemonSprite pokemonId={row.resolved.id} pokemonName={row.resolved.name} className="h-6 w-6 shrink-0 object-contain" />
            <span className="font-medium">{formatPokemonName(row.resolved.name)}</span>
            {formatPokemonName(row.resolved.name).toLowerCase() !== row.raw.toLowerCase() && <span className="text-xs text-muted-foreground">from “{row.raw}”</span>}
          </span>
        ) : (
          <span className="font-medium">“{row.raw}”</span>
        )}
        {purpose === 'rosters' && row.coach && <span className="text-xs text-muted-foreground">{row.coach}</span>}
        {row.points !== null && <span className="text-xs tabular-nums">{row.points} pts</span>}
        {row.teraBanned && <span className="text-xs text-muted-foreground">Tera banned</span>}
        <StatusPill tone={row.status === 'ok' && row.warnings.length ? 'warn' : status.tone} className="ml-auto">{status.text}</StatusPill>
      </div>
      {row.warnings.map(w => <p key={w} className="text-xs text-muted-foreground">{w}</p>)}
      {(row.suggestions.length > 0 || row.status === 'unknown' || fixed) && (
        <div className="flex flex-wrap gap-1.5">
          {row.suggestions.map(s => (
            <Button key={s.id} type="button" size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={() => onFix(s.name)}>
              Use {formatPokemonName(s.name)}
            </Button>
          ))}
          {row.status === 'unknown' && (
            <Button type="button" size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => onFix('')}>Skip</Button>
          )}
          {fixed && (
            <Button type="button" size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => onFix(null)}>Undo</Button>
          )}
        </div>
      )}
    </li>
  )
}

function Mapping({ idp, purpose, table, layout, detected, onChange }: {
  idp: string
  purpose: 'pool' | 'rosters'
  table: TableRow[]
  layout: SheetLayout
  detected: boolean
  onChange: (layout: SheetLayout) => void
}) {
  const width = tableWidth(table)
  const header = headerRow(table, layout.headerLine)
  const options = Array.from({ length: width }, (_, col) => {
    const h = header?.cells[col]?.trim()
    return { col, text: h ? `${columnLetter(col)} · ${h}` : `Column ${columnLetter(col)}` }
  })
  const column = (key: string, labelText: string, value: number | null, set: (col: number | null) => void, optional = false): ReactNode => (
    <label key={key} htmlFor={`${idp}-${key}`} className="flex flex-col gap-1 text-xs font-medium">
      {labelText}
      <select
        id={`${idp}-${key}`}
        name={`${idp}-${key}`}
        className={HQ_SELECT}
        value={value ?? ''}
        onChange={e => set(e.target.value === '' ? null : Number(e.target.value))}
      >
        {optional && <option value="">None</option>}
        {options.map(o => <option key={o.col} value={o.col}>{o.text}</option>)}
      </select>
    </label>
  )

  return (
    <details className="rounded-md border p-2" open={!detected}>
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 text-sm">
        <span className="font-semibold">{detected ? 'Detected' : 'Choose the columns'}:</span>
        <span>{LAYOUT_LABELS[layout.kind]}, headers on row {layout.headerLine}</span>
        <span className="text-xs text-primary">Change columns</span>
      </summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label htmlFor={`${idp}-kind`} className="flex flex-col gap-1 text-xs font-medium">
          Layout
          <select id={`${idp}-kind`} name={`${idp}-kind`} className={HQ_SELECT} value={layout.kind}
            onChange={e => onChange(layoutFor(table, e.target.value as LayoutKind, layout.headerLine))}>
            {LAYOUT_KINDS[purpose].map(k => <option key={k} value={k}>{LAYOUT_LABELS[k]}</option>)}
          </select>
        </label>
        <label htmlFor={`${idp}-header`} className="flex flex-col gap-1 text-xs font-medium">
          Header row
          <select id={`${idp}-header`} name={`${idp}-header`} className={HQ_SELECT} value={layout.headerLine}
            onChange={e => onChange(layoutFor(table, layout.kind, Number(e.target.value)))}>
            {table.slice(0, 15).map(r => (
              <option key={r.line} value={r.line}>Row {r.line}: {r.cells.filter(Boolean).slice(0, 3).join(' · ').slice(0, 40)}</option>
            ))}
          </select>
        </label>

        {layout.kind === 'pool-rows' && <>
          {column('name', 'Pokémon', layout.nameCol, c => onChange({ ...layout, nameCol: c ?? 0 }))}
          {column('cost', layout.costKind === 'points' ? 'Points' : 'Tier', layout.costCol, c => onChange({ ...layout, costCol: c ?? 0 }))}
          <label htmlFor={`${idp}-cost-kind`} className="flex flex-col gap-1 text-xs font-medium">
            That column holds
            <select id={`${idp}-cost-kind`} name={`${idp}-cost-kind`} className={HQ_SELECT} value={layout.costKind}
              onChange={e => onChange({ ...layout, costKind: e.target.value as 'points' | 'tier' })}>
              <option value="points">Points (a number)</option>
              <option value="tier">Tier (S, A, B… or “18 pts”)</option>
            </select>
          </label>
          {column('banned', 'Banned flag', layout.bannedCol, c => onChange({ ...layout, bannedCol: c }), true)}
          {column('tera', 'Tera banned flag', layout.teraBannedCol, c => onChange({ ...layout, teraBannedCol: c }), true)}
        </>}

        {layout.kind === 'pool-board' && <>
          <p className="text-xs sm:col-span-2">
            {layout.pointColumns.length
              ? `Point columns: ${layout.pointColumns.map(p => p.points).join(', ')}`
              : 'No “30 Points” style headers on this row. Pick the header row, or switch to Table.'}
          </p>
          {column('banned', 'Banned column', layout.bannedCol, c => onChange({ ...layout, bannedCol: c }), true)}
          {column('tera', 'Tera Banned column', layout.teraBannedCol, c => onChange({ ...layout, teraBannedCol: c }), true)}
        </>}

        {layout.kind === 'rosters-rows' && <>
          {column('coach', 'Coach or team', layout.coachCol, c => onChange({ ...layout, coachCol: c ?? 0 }))}
          {column('pokemon', 'Pokémon', layout.pokemonCol, c => onChange({ ...layout, pokemonCol: c ?? 0 }))}
          {column('points', 'Points', layout.pointsCol, c => onChange({ ...layout, pointsCol: c }), true)}
        </>}

        {layout.kind === 'rosters-grid' && (
          layout.coaches.length === 0
            ? <p className="text-xs sm:col-span-2">No repeated “Pts. / Pokémon” headers on this row. Pick the header row, or switch to Table.</p>
            : layout.coaches.map((coach, i) => (
              <fieldset key={i} className="grid grid-cols-2 gap-2 rounded border p-2 sm:col-span-2">
                <legend className="px-1 text-xs font-semibold">{coach.name}</legend>
                {column(`coach-${i}-pokemon`, 'Pokémon', coach.pokemonCol, c => onChange({ ...layout, coaches: layout.coaches.map((x, j) => (j === i ? { ...x, pokemonCol: c ?? 0 } : x)) }))}
                {column(`coach-${i}-points`, 'Points', coach.pointsCol, c => onChange({ ...layout, coaches: layout.coaches.map((x, j) => (j === i ? { ...x, pointsCol: c } : x)) }), true)}
              </fieldset>
            ))
        )}
      </div>
    </details>
  )
}
