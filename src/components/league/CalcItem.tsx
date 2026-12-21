import { useId, useMemo } from 'react'
import { Generations, toID } from '@smogon/calc'

type Props = {
  label: string
  gen: 6 | 9
  value: string
  onChange: (value: string) => void
}

export function CalcItem({ label, gen, value, onChange }: Props) {
  const list = useId().replace(/:/g, '') + '-calc-items'
  const items = useMemo(() => [...Generations.get(gen).items].map(i => i.name).sort(), [gen])
  const suggestions = useMemo(() => items.map(item => <option key={item} value={item} />), [items])
  const unknown = value.trim() && !Generations.get(gen).items.get(toID(value))
  return <div className="min-w-0 space-y-1">
    <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      Held item
      <input aria-label={label + ' held item'} autoComplete="off" list={list} maxLength={60}
        className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base text-foreground focus-visible:ring-2 focus-visible:ring-ring md:h-8 md:text-sm"
        placeholder="None" value={value} onChange={e => onChange(e.target.value)} />
    </label>
    <datalist id={list}>{suggestions}</datalist>
    {unknown && <p className="text-xs text-amber-700 dark:text-amber-400">Unrecognized item. Calculating without it.</p>}
  </div>
}
