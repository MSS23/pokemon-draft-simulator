'use client'

import { useId, useRef, useState } from 'react'
import { Calculator, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CollapsibleBlock, HQCard, SectionHeader } from '@/components/team-hq/ui'
import { useSpeedOverrides } from '@/components/league/prep/PrepSpeedTab'
import { calcHandoffText } from '@/lib/prep/exports'
import type { StatSystem } from '@/lib/prep/format-rules'
import type { PrepMon } from '@/lib/prep/types'
import { copyText } from './MyTeamCard'
import { usePrepRules } from './PrepRulesContext'
import { useScoutingBook } from './useScoutingBook'

export const CALC_LINKS = [
  { label: 'Open Showdown calc', href: 'https://calc.pokemonshowdown.com/' },
  { label: 'Open VGC Multi Calc', href: 'https://vgcmulticalc.com/' },
] as const

/**
 * "Copy both teams for Showdown calc": my sets plus their roster as Showdown text, for an
 * outside calc's import box. Their side is species, my own speed reads and the scouted sets
 * I put in prep, never their prep.
 */
export function CalcHandoff({ mine, theirs, storeKey, teamId, opponentId }: {
  mine: PrepMon[]
  theirs: PrepMon[]
  storeKey: string | null
  teamId?: string
  opponentId?: string
}) {
  const rules = usePrepRules()
  const id = useId().replace(/:/g, '')
  const field = useRef<HTMLTextAreaElement>(null)
  const { overrides } = useSpeedOverrides(storeKey, teamId, opponentId)
  const { applied } = useScoutingBook(storeKey, teamId, opponentId).book
  const [unitChoice, setUnit] = useState<StatSystem>('ev')
  const unit = rules.statSystem === 'sp' ? unitChoice : 'ev'
  const [status, setStatus] = useState('')
  const text = calcHandoffText(mine, theirs, overrides, rules, unit, applied)
  const copy = (value: string, what: string) => copyText(value, field.current).then(s => setStatus(s === 'Copied.' ? `Copied ${what}.` : s))
  const reads = theirs.filter(m => overrides[m.pickId]).length
  const scouted = theirs.filter(m => applied[m.pickId]).length

  return (
    <HQCard data-calc-handoff className="space-y-3">
      <SectionHeader
        icon={Calculator}
        as="h3"
        title="Calc handoff"
        hint={`Your sets and their roster as Showdown text. Their side is species only${reads ? `, plus your ${reads} speed ${reads === 1 ? 'read' : 'reads'}` : ''}${scouted ? `, plus ${scouted} scouted ${scouted === 1 ? 'set' : 'sets'} (named "Scouted")` : ''}: never their prep.`}
      />
      {rules.statSystem === 'sp' && (
        <div role="group" aria-label="Calc units" className="flex flex-wrap gap-2">
          {(['ev', 'sp'] as const).map(u => (
            <Button key={u} type="button" size="sm" className="h-11 md:h-8" aria-pressed={unit === u}
              variant={unit === u ? 'default' : 'outline'} onClick={() => { setUnit(u); setStatus('') }}>
              {u === 'sp' ? 'Stat Points' : 'Showdown EVs'}
            </Button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" className="h-11 md:h-8" onClick={() => copy(text.both, 'both teams')}>Copy both teams for Showdown calc</Button>
        <Button type="button" size="sm" variant="outline" className="h-11 md:h-8" onClick={() => copy(text.mine, 'your team')}>Copy my team</Button>
        <Button type="button" size="sm" variant="outline" className="h-11 md:h-8" onClick={() => copy(text.theirs, 'their team')}>Copy their team</Button>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {CALC_LINKS.map(l => (
          <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline md:min-h-8">
            {l.label}<ExternalLink className="h-3.5 w-3.5" aria-hidden /><span className="sr-only"> (opens in a new tab)</span>
          </a>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Paste into the calc&apos;s Import box. {rules.statSystem === 'sp' ? 'Choose Stat Points only if your calc reads them; the Showdown calc needs EVs.' : ''}</p>
      <CollapsibleBlock title="Preview" headingLevel={null} bodyClassName="pb-1">
        <label htmlFor={`${id}-text`} className="sr-only">Both teams for a damage calc</label>
        <textarea ref={field} id={`${id}-text`} name="calc-handoff" readOnly rows={10} value={text.both}
          className="w-full min-w-0 rounded-md border border-input bg-muted/40 p-2 font-mono text-xs text-foreground" />
      </CollapsibleBlock>
      <p role="status" className="text-xs text-muted-foreground">{status}</p>
    </HQCard>
  )
}
