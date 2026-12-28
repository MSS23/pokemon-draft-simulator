'use client'

import { Fragment, useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Gamepad2, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CollapsibleBlock, EmptyState, HQCard, SectionHeader } from '@/components/team-hq/ui'
import { TrainerForm, type TrainerState } from './TrainerForm'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { teamSheetRows, type TeamSheetRow } from '@/lib/prep/exports'
import { formatRentalCode, parseRentalCode, type BuildState } from '@/lib/prep/team-builder'
import { TRAINER_FIELDS, type TrainerInfo } from '@/lib/prep/trainer-info'
import type { PrepData, PrepMon } from '@/lib/prep/types'

/** While printing, only the sheet prints: everything else on the page is hidden. */
const PRINT_CSS = '@media print { body > *:not([data-print-sheet]) { display: none !important; } [data-print-sheet] { display: block !important; } @page { margin: 12mm; } } @media screen { [data-print-sheet] { display: none; } }'

/** A VGC-style team list: species, item, ability, Tera (formats with Tera), moves and level. */
export function TeamSheet({ rows, teamName, formatLabel, rental, tera, trainer }: {
  rows: TeamSheetRow[]
  teamName: string
  formatLabel: string
  rental?: string
  tera: boolean
  trainer: TrainerInfo
}) {
  return (
    <div data-team-sheet className="space-y-3 text-sm text-foreground print:text-black">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-2">
        <div>
          <p className="text-base font-bold">{teamName || 'My team'}</p>
          <p className="text-xs text-muted-foreground print:text-black">{formatLabel} · Level {rows[0]?.level ?? ''}</p>
        </div>
        {rental && <p className="text-xs">Rental code: <span className="font-mono font-semibold">{formatRentalCode(rental)}</span></p>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {TRAINER_FIELDS.map(f => (
          <Fragment key={f.key}>
            <dt className="text-muted-foreground print:text-black">{f.label}</dt>
            <dd data-sheet-field={f.key} className="border-b break-words [overflow-wrap:anywhere]">{trainer[f.key].trim() || '\u00a0'}</dd>
          </Fragment>
        ))}
      </dl>
      <ol className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2 print:grid-cols-2">
        {rows.map(r => (
          <li key={r.pickId} data-sheet-row={r.species} className="break-inside-avoid rounded-lg border p-2">
            <p className="font-semibold">{r.species}</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs">
              <dt className="text-muted-foreground print:text-black">Item</dt><dd className="break-words">{r.item || '—'}</dd>
              <dt className="text-muted-foreground print:text-black">Ability</dt><dd className="break-words">{r.ability || '—'}</dd>
              {tera && <><dt className="text-muted-foreground print:text-black">Tera Type</dt><dd>{r.tera || '—'}</dd></>}
              <dt className="text-muted-foreground print:text-black">Level</dt><dd>{r.level}</dd>
            </dl>
            <ul className="mt-1 grid grid-cols-2 gap-x-2 text-xs">
              {r.moves.map((m, i) => <li key={i} className="border-b py-0.5 break-words">{m || '—'}</li>)}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Switch extras on Build: a private Rental Team code for this built team and a printable team sheet. */
export function SwitchTeamPanel({ build, setBuild, roster, data, teamName, trainer }: {
  build: BuildState
  setBuild: (fn: (prev: BuildState) => BuildState) => void
  roster: PrepMon[]
  data: PrepData | null
  teamName: string
  trainer: TrainerState
}) {
  const rules = usePrepRules()
  const id = useId().replace(/:/g, '')
  const [draft, setDraft] = useState(build.rental ? formatRentalCode(build.rental) : '')
  const [message, setMessage] = useState('')
  const [printing, setPrinting] = useState(false)
  const rows = teamSheetRows(build, roster, data, rules)

  useEffect(() => {
    if (!printing) return
    const done = () => setPrinting(false)
    window.addEventListener('afterprint', done, { once: true })
    window.print()
    return () => window.removeEventListener('afterprint', done)
  }, [printing])

  const save = () => {
    const parsed = parseRentalCode(draft)
    if ('error' in parsed) return setMessage(parsed.error)
    setBuild(b => ({ ...b, rental: parsed.code }))
    setDraft(formatRentalCode(parsed.code))
    setMessage('Saved. Only you can see it.')
  }
  const clear = () => {
    setBuild(b => { const next = { ...b }; delete next.rental; return next })
    setDraft('')
    setMessage('Code removed.')
  }
  const sheet = <TeamSheet rows={rows} teamName={teamName} formatLabel={rules.label} rental={build.rental} tera={rules.tera} trainer={trainer.info} />

  return (
    <HQCard data-switch-panel className="space-y-3">
      <SectionHeader icon={Gamepad2} as="h3" title="Switch team" hint="Rental code and a printable team sheet for this built team." />
      <form className="space-y-1" onSubmit={e => { e.preventDefault(); save() }}>
        <label htmlFor={`${id}-rental`} className="text-xs font-medium text-muted-foreground">Rental Team code</label>
        <div className="flex flex-wrap gap-2">
          <input id={`${id}-rental`} name="rental-code" value={draft} maxLength={30} autoComplete="off" spellCheck={false}
            placeholder="e.g. ABCD 1234 EF" onChange={e => { setDraft(e.target.value); setMessage('') }}
            className="h-11 md:h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-sm uppercase text-foreground focus:outline-none focus:ring-2 focus:ring-ring" />
          <Button type="submit" size="sm" className="h-11 md:h-8" disabled={!draft.trim()}>Save code</Button>
          {build.rental && <Button type="button" size="sm" variant="outline" className="h-11 md:h-8" onClick={clear}>Clear</Button>}
        </div>
        <p className="text-xs text-muted-foreground">Private to you, never shown to your opponent. Checked loosely: letters and digits.</p>
        <p role="status" className="text-xs">{message}</p>
      </form>
      <TrainerForm {...trainer} />
      <div className="border-t pt-1">
        <CollapsibleBlock title="Printable team sheet" icon={Printer} headingLevel="h4"
          summary={rows.length ? `${rows.length} Pokémon from your Build` : 'Choose who you bring first.'} bodyClassName="space-y-3 pb-2">
          {rows.length ? (
            <>
              <div className="rounded-lg border bg-background p-3">{sheet}</div>
              <Button type="button" size="sm" className="h-11 md:h-8" onClick={() => setPrinting(true)}>
                <Printer className="mr-1 h-4 w-4" aria-hidden />Print team sheet
              </Button>
              <p className="text-xs text-muted-foreground">Prints this sheet only. Choose “Save as PDF” in the print dialog for a file.</p>
            </>
          ) : <EmptyState text="Choose who you bring first." />}
        </CollapsibleBlock>
      </div>
      {printing && createPortal(<div data-print-sheet className="bg-white p-4 text-black"><style>{PRINT_CSS}</style>{sheet}</div>, document.body)}
    </HQCard>
  )
}
