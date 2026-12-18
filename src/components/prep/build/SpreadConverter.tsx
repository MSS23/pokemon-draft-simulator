'use client'

import { useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatEVs } from '@/lib/pokepaste-parser'
import { STAT_RULES, type Investment, type StatSystem } from '@/lib/prep/format-rules'
import { equivalentSpread, investedTotal, spreadError } from '@/lib/prep/stats'
import { STAT_KEYS, STAT_LABEL } from '@/lib/prep/team-builder'

interface Props {
  initial: Investment
  unit: StatSystem
  /** In the builder the result must be in the format's unit. A pasted set can change units. */
  formatUnit?: StatSystem
  onApply?: (invest: Investment, system: StatSystem) => void
}

export function SpreadConverter(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <div className="min-w-0 border-t">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 min-h-11 text-sm font-semibold text-primary">
        <ArrowLeftRight className="size-4" aria-hidden="true" /> EV ↔ SP converter
      </button>
      {open && <Editor {...props} close={() => setOpen(false)} />}
    </div>
  )
}

function Editor({ initial, unit, formatUnit, onApply, close }: Props & { close: () => void }) {
  const [source, setSource] = useState(unit)
  const [inputs, setInputs] = useState(() => ({
    ev: unit === 'ev' ? initial : equivalentSpread(initial, unit),
    sp: unit === 'sp' ? initial : equivalentSpread(initial, unit),
  }))
  const values = inputs[source]
  const setValues = (next: Investment) => setInputs({
    ev: source === 'ev' ? next : equivalentSpread(next, source),
    sp: source === 'sp' ? next : equivalentSpread(next, source),
  })
  const [notice, setNotice] = useState('')
  const target = source === 'sp' ? 'ev' : 'sp'
  const from = STAT_RULES[source]
  const to = STAT_RULES[target]
  const converted = equivalentSpread(values, source)
  const invalid = spreadError(from, values)
  const over = spreadError(to, converted)
  const result = formatUnit ?? target
  const apply = result === source ? values : converted
  const line = `${target === 'sp' ? 'SPs' : 'EVs'}: ${formatEVs(converted as Record<string, number>)}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(line)
      setNotice('Copied')
    } catch {
      setNotice('Select the spread above to copy it.')
    }
  }
  return (
    <div className="space-y-3 pb-3 text-xs">
      <p className="text-muted-foreground">Level 50 with 31 IVs. The first 4 EVs give 1 SP, then each 8 EVs give another. Level 100 stats can differ.</p>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
        {(['ev', 'sp'] as const).map(system => (
          <Button key={system} type="button" size="sm" variant={source === system ? 'outline' : 'ghost'}
            className="h-11 px-1" aria-pressed={source === system}
            onClick={() => {
              if (source === system) return
              setSource(system)
              setNotice('')
            }}>
            {system === 'ev' ? 'EVs → SP' : 'SP → EVs'}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap justify-between gap-1 tabular-nums font-semibold">
        <span>{investedTotal(values)}/{from.total} {from.units}</span>
        <span>{invalid ? '—' : investedTotal(converted)}/{to.total} {to.units}</span>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {STAT_KEYS.map(k => (
          <label key={k} className="flex flex-col text-center font-medium gap-1">
            {STAT_LABEL[k]}
            <input type="text" inputMode="numeric" aria-label={`Convert ${STAT_LABEL[k]} ${from.units}`}
              className="min-w-0 w-full h-11 rounded-lg border bg-background text-center tabular-nums text-base"
              placeholder="0" value={values[k] || ''} onFocus={e => e.currentTarget.select()}
              onChange={e => {
                const raw = e.target.value
                if (!/^\d{0,3}$/.test(raw)) return
                setValues({ ...values, [k]: Number(raw) })
                setNotice('')
              }} />
            <span className="text-muted-foreground">{invalid ? '—' : converted[k] ?? 0} {to.unit}</span>
          </label>
        ))}
      </div>
      <div aria-live="polite">
        {invalid || over
          ? <p className="font-medium text-destructive">{invalid || `${over}. Lower the spread to fit the ${to.unit} limit.`}</p>
          : <p className="select-all font-mono break-words">{investedTotal(converted) ? line : `Enter up to ${from.perStat} ${from.units} per stat.`}</p>}
        {notice && <p>{notice}</p>}
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        {onApply && <Button className="h-11" type="button" size="sm"
          disabled={!!invalid || (result === target && !!over) || !investedTotal(apply)}
          onClick={() => { onApply(apply, result); close() }}>
          Apply {STAT_RULES[result].units}
        </Button>}
        <Button className="h-11" type="button" size="sm" variant="outline"
          disabled={!!invalid || !!over || !investedTotal(converted)} onClick={copy}>Copy {to.units}</Button>
        <Button className="h-11" type="button" size="sm" variant="ghost"
          onClick={() => { setValues({}); setNotice('') }}>Clear</Button>
      </div>
    </div>
  )
}
