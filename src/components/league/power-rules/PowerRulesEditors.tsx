'use client'

/**
 * Editors for the commissioner power-rules (src/lib/league-rules): Tera Captains, complex bans
 * and separate Mega / forme pricing. Used by create-draft (League rules panel) and, after
 * creation, by LeaguePowerRulesPanel. Controlled: they edit the stored rule shapes directly.
 */
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fetchPokemonForFormat, loadPokemonForms } from '@/lib/pokemon-api'
import { describeBan } from '@/lib/league-rules/legality'
import { planFormesForFormat } from '@/lib/league-rules/forme-pricing'
import { BAN_TARGETS, TERA_TYPE_NAMES, type BanTarget, type ComplexBan, type TeraCaptainRules } from '@/lib/league-rules/schema'
import { DEFAULT_POWER_RULES, formePricingAllowed, type FormePricingDraft, type PowerRulesDraft } from '@/lib/league-rules/draft-form'
import { formatPokemonName, getTypeColor, getTypeTextColor } from '@/utils/pokemon'

const intOrNull = (v: string) => (/^\d+$/.test(v.trim()) ? Math.min(5000, parseInt(v, 10)) : null)

/** The built-in format's pool (none for custom pools). */
const useFormatPool = (formatId: string | null | undefined, enabled = true) => useQuery({
  queryKey: ['power-rules-pool', formatId],
  queryFn: () => fetchPokemonForFormat(formatId!),
  enabled: enabled && !!formatId && formatId !== 'custom',
  staleTime: 30 * 60 * 1000,
}).data

/** Display names of the format's pool, for the Pokémon boxes' suggestions. */
export function usePoolNames(formatId: string | null | undefined): string[] {
  const data = useFormatPool(formatId)
  return useMemo(() => [...new Set((data ?? []).map(p => formatPokemonName(p.name)))].sort(), [data])
}

/** A list of names: type (with suggestions) and press Enter or Add; tap a chip's x to remove it. */
export function ChipsInput({ id, label, hint, values, onChange, suggestions = [], max = 50 }: {
  id: string
  label: string
  hint?: string
  values: string[]
  onChange: (values: string[]) => void
  suggestions?: string[]
  max?: number
}) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const value = draft.trim().slice(0, 60)
    if (!value || values.length >= max || values.some(v => v.toLowerCase() === value.toLowerCase())) return setDraft('')
    onChange([...values, value])
    setDraft('')
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs font-medium">{label}</Label>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {values.map(v => (
            <li key={v} className="inline-flex items-center gap-1 rounded-full border bg-background pl-2.5 text-xs">
              {v}
              <button type="button" className="inline-flex h-11 w-9 items-center justify-center sm:h-7 sm:w-7" aria-label={`Remove ${v}`}
                onClick={() => onChange(values.filter(x => x !== v))}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-1.5">
        <Input id={id} name={id} list={suggestions.length ? `${id}-list` : undefined} value={draft} autoComplete="off"
          className="min-h-11 min-w-0 flex-1" placeholder="Type a name"
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <Button type="button" variant="outline" className="min-h-11" onClick={add} disabled={!draft.trim()}>Add</Button>
      </div>
      {suggestions.length > 0 && <datalist id={`${id}-list`}>{suggestions.map(s => <option key={s} value={s} />)}</datalist>}
    </div>
  )
}

function NumberBox({ id, label, value, onChange, placeholder }: { id: string; label: string; value: number | null; onChange: (v: number | null) => void; placeholder?: string }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs font-medium">{label}</Label>
      <Input id={id} name={id} inputMode="numeric" className="min-h-11 w-28" placeholder={placeholder}
        value={value ?? ''} onChange={e => onChange(intOrNull(e.target.value.replace(/\D/g, '')))} />
    </div>
  )
}

export function TeraCaptainRulesEditor({ value, onChange, pokemonNames }: {
  value: TeraCaptainRules
  onChange: (next: TeraCaptainRules) => void
  pokemonNames: string[]
}) {
  const set = (patch: Partial<TeraCaptainRules>) => onChange({ ...value, ...patch })
  return (
    <fieldset className="space-y-3">
      <legend className="sr-only">Tera Captains</legend>
      <div className="flex items-start gap-3">
        <input type="checkbox" id="pr-tera-enabled" name="pr-tera-enabled" className="mt-1 h-4 w-4"
          checked={value.enabled} onChange={e => set({ enabled: e.target.checked })} />
        <div>
          <Label htmlFor="pr-tera-enabled" className="cursor-pointer text-sm font-medium">Tera Captains</Label>
          <p className="text-xs text-muted-foreground">Each coach declares captains after the draft. Only captains may Terastallize.</p>
        </div>
      </div>
      {value.enabled && (
        <div className="space-y-3 sm:pl-7">
          <div className="flex flex-wrap gap-3">
            <div className="space-y-1">
              <Label htmlFor="pr-tera-count" className="text-xs font-medium">Captains per team</Label>
              <select id="pr-tera-count" name="pr-tera-count" className="min-h-11 w-28 rounded-md border bg-background px-2 text-sm"
                value={value.captainsPerTeam} onChange={e => set({ captainsPerTeam: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <NumberBox id="pr-tera-combined" label="Max points combined" placeholder="No cap" value={value.maxCombinedPoints} onChange={v => set({ maxCombinedPoints: v })} />
            <NumberBox id="pr-tera-each" label="Max points each" placeholder="No cap" value={value.maxPointsEach} onChange={v => set({ maxPointsEach: v })} />
          </div>
          <ChipsInput id="pr-tera-ineligible" label="May not be captains" hint="Still draftable, never a captain (e.g. Terapagos)."
            values={value.ineligiblePokemon} onChange={ineligiblePokemon => set({ ineligiblePokemon })} suggestions={pokemonNames} max={200} />
          <ChipsInput id="pr-tera-banned-mons" label="May not Terastallize" values={value.teraBannedPokemon}
            onChange={teraBannedPokemon => set({ teraBannedPokemon })} suggestions={pokemonNames} max={200} />
          <div className="space-y-1">
            <p className="text-xs font-medium" id="pr-tera-types-label">Banned Tera types</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="pr-tera-types-label">
              {TERA_TYPE_NAMES.map(type => {
                const on = value.teraBannedTypes.includes(type)
                return (
                  <button key={type} type="button" aria-pressed={on}
                    className="min-h-11 rounded-full border px-3 text-xs font-semibold sm:min-h-8"
                    style={on ? { background: getTypeColor(type), color: getTypeTextColor(type), borderColor: 'transparent' } : undefined}
                    onClick={() => set({ teraBannedTypes: on ? value.teraBannedTypes.filter(t => t !== type) : [...value.teraBannedTypes, type] })}>
                    {type}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pr-tera-deadline" className="text-xs font-medium">Declaration deadline (optional)</Label>
            <Input id="pr-tera-deadline" name="pr-tera-deadline" type="datetime-local" className="min-h-11 w-60 dark:[color-scheme:dark]"
              value={value.declarationDeadline ? toLocalInput(value.declarationDeadline) : ''}
              onChange={e => set({ declarationDeadline: e.target.value ? new Date(e.target.value).toISOString() : null })} />
            <p className="text-xs text-muted-foreground">After it, coaches can no longer change their captains. Your local time.</p>
          </div>
        </div>
      )}
    </fieldset>
  )
}

function toLocalInput(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const TARGET_LABEL: Record<BanTarget, string> = { move: 'Move', ability: 'Ability', item: 'Held item', tera: 'Tera type' }
const TARGET_PLURAL: Record<BanTarget, string> = { move: 'Moves', ability: 'Abilities', item: 'Held items', tera: 'Tera types' }

/** Move, ability and item names from @smogon/calc, loaded only when the Add ban form needs them. */
function useBanValueSuggestions(target: BanTarget): string[] {
  const [names, setNames] = useState<Record<'move' | 'ability' | 'item', string[]> | null>(null)
  useEffect(() => {
    if (target === 'tera' || names) return
    let live = true
    void import('@smogon/calc').then(({ Generations }) => {
      const gen = Generations.get(9)
      if (live) setNames({ move: [...gen.moves].map(m => m.name), ability: [...gen.abilities].map(a => a.name), item: [...gen.items].map(i => i.name) })
    }).catch(() => { /* free text still works */ })
    return () => { live = false }
  }, [target, names])
  return target === 'tera' ? [...TERA_TYPE_NAMES] : names?.[target] ?? []
}

export function ComplexBansEditor({ value, onChange, pokemonNames }: {
  value: ComplexBan[]
  onChange: (next: ComplexBan[]) => void
  pokemonNames: string[]
}) {
  const [scope, setScope] = useState<'all' | 'pokemon'>('all')
  const [names, setNames] = useState<string[]>([])
  const [target, setTarget] = useState<BanTarget>('move')
  const [values, setValues] = useState<string[]>([])
  const [note, setNote] = useState('')
  const suggestions = useBanValueSuggestions(target)
  const ready = values.length > 0 && (scope === 'all' || names.length > 0) && value.length < 100
  const add = () => {
    if (!ready) return
    const ban: ComplexBan = {
      id: `ban-${Date.now().toString(36)}-${value.length}`,
      scope: scope === 'all' ? { kind: 'all' } : { kind: 'pokemon', names },
      target,
      values,
      ...(note.trim() && { note: note.trim().slice(0, 200) }),
    }
    onChange([...value, ban])
    setNames([]); setValues([]); setNote('')
  }
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Complex bans</legend>
      <p className="text-xs text-muted-foreground">Ban a move, ability, item or Tera type for every Pokémon or for named ones. Prep, pasted teams and team sheets flag a set that breaks one.</p>
      {value.length > 0 && (
        <ul className="space-y-1.5" aria-label="Complex bans">
          {value.map(ban => (
            <li key={ban.id} className="flex items-start justify-between gap-2 rounded-lg border bg-background p-2 text-sm">
              <div className="min-w-0 break-words">
                <p>{describeBan(ban)}</p>
                {ban.note && <p className="text-xs text-muted-foreground">{ban.note}</p>}
              </div>
              <Button type="button" variant="ghost" size="sm" className="min-h-11 shrink-0 sm:min-h-8" aria-label={`Remove ban: ${describeBan(ban)}`}
                onClick={() => onChange(value.filter(b => b.id !== ban.id))}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-3 rounded-lg border border-dashed p-3">
        <p className="text-xs font-semibold">Add ban</p>
        <div className="flex flex-wrap gap-3">
          <div className="space-y-1">
            <Label htmlFor="pr-ban-scope" className="text-xs font-medium">Applies to</Label>
            <select id="pr-ban-scope" name="pr-ban-scope" className="min-h-11 rounded-md border bg-background px-2 text-sm"
              value={scope} onChange={e => setScope(e.target.value as 'all' | 'pokemon')}>
              <option value="all">All Pokémon</option>
              <option value="pokemon">Specific Pokémon</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pr-ban-target" className="text-xs font-medium">Bans a</Label>
            <select id="pr-ban-target" name="pr-ban-target" className="min-h-11 rounded-md border bg-background px-2 text-sm"
              value={target} onChange={e => { setTarget(e.target.value as BanTarget); setValues([]) }}>
              {BAN_TARGETS.map(t => <option key={t} value={t}>{TARGET_LABEL[t]}</option>)}
            </select>
          </div>
        </div>
        {scope === 'pokemon' && (
          <ChipsInput id="pr-ban-names" label="Pokémon" values={names} onChange={setNames} suggestions={pokemonNames} />
        )}
        <ChipsInput id="pr-ban-values" label={`${TARGET_PLURAL[target]} to ban`} values={values} onChange={setValues} suggestions={suggestions} />
        <div className="space-y-1">
          <Label htmlFor="pr-ban-note" className="text-xs font-medium">Note (optional)</Label>
          <Input id="pr-ban-note" name="pr-ban-note" className="min-h-11" maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder="Why, or where the rule comes from" />
        </div>
        <Button type="button" variant="outline" className="min-h-11" disabled={!ready} onClick={add}>
          <Plus className="mr-1 h-4 w-4" aria-hidden="true" /> Add ban
        </Button>
      </div>
    </fieldset>
  )
}

/** Shared or separate Mega / forme pricing, with a price box per forme grouped by species. */
export function FormePricingEditor({ value, onChange, formatId }: {
  value: FormePricingDraft
  onChange: (next: FormePricingDraft) => void
  formatId: string
}) {
  const set = (patch: Partial<FormePricingDraft>) => onChange({ ...value, ...patch })
  const separate = value.mode === 'separate'
  const pool = useFormatPool(formatId, separate)
  const { data: rows } = useQuery({ queryKey: ['pokemon-forms'], queryFn: () => loadPokemonForms(), enabled: separate, staleTime: Infinity })
  const [search, setSearch] = useState('')
  const groups = useMemo(() => {
    if (!separate || !pool || !rows) return []
    const plan = planFormesForFormat(formatId, pool, rows, { mode: 'separate', prices: {} })
    const bySpecies = new Map<string, Array<{ slug: string; cost: number }>>()
    for (const { form, cost } of plan.added) bySpecies.set(form.baseName, [...(bySpecies.get(form.baseName) ?? []), { slug: form.name, cost }])
    const q = search.trim().toLowerCase()
    return [...bySpecies].filter(([species, formes]) => !q || [species, ...formes.map(f => formatPokemonName(f.slug))].some(n => formatPokemonName(n).toLowerCase().includes(q)))
  }, [separate, pool, rows, formatId, search])
  const setPrice = (slug: string, raw: string) => {
    const prices = { ...value.prices }
    const n = intOrNull(raw.replace(/\D/g, ''))
    if (n === null) delete prices[slug]
    else prices[slug] = n
    set({ prices })
  }
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Megas and alternate formes</legend>
      <div className="flex flex-col gap-2 sm:flex-row sm:gap-4" role="radiogroup" aria-label="Forme pricing">
        {(['shared', 'separate'] as const).map(mode => (
          <label key={mode} htmlFor={`pr-forme-${mode}`} className="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
            <input type="radio" id={`pr-forme-${mode}`} name="pr-forme-mode" value={mode} className="mt-1 h-4 w-4"
              checked={value.mode === mode} onChange={() => set({ mode })} />
            <span>
              <span className="font-medium">{mode === 'shared' ? 'Shared with the species' : 'Priced separately'}</span>
              <span className="block text-xs text-muted-foreground">
                {mode === 'shared' ? 'Drafting Charizard brings its Megas. Default.' : 'Each Mega or forme is its own pick with its own price.'}
              </span>
            </span>
          </label>
        ))}
      </div>
      {separate && (
        <div className="space-y-3 sm:pl-6">
          <div className="flex items-start gap-3">
            <input type="checkbox" id="pr-forme-exclusive" name="pr-forme-exclusive" className="mt-1 h-4 w-4"
              checked={value.exclusive} onChange={e => set({ exclusive: e.target.checked })} />
            <div>
              <Label htmlFor="pr-forme-exclusive" className="cursor-pointer text-sm font-medium">One forme per species</Label>
              <p className="text-xs text-muted-foreground">Drafting Mega Charizard X takes Charizard and Mega Charizard Y out of the pool.</p>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pr-forme-search" className="text-xs font-medium">Forme prices</Label>
            <p className="text-xs text-muted-foreground">Leave a box empty to use the format&apos;s price (shown faded).</p>
            <Input id="pr-forme-search" name="pr-forme-search" className="min-h-11" placeholder="Find a species" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {!rows || !pool ? <p className="text-xs text-muted-foreground">Loading formes…</p>
              : groups.length === 0 ? <p className="text-xs text-muted-foreground">No formes match.</p>
              : groups.map(([species, formes]) => (
                <div key={species} className="rounded-lg border bg-background p-2">
                  <p className="text-xs font-semibold">{formatPokemonName(species)}</p>
                  <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {formes.map(f => (
                      <div key={f.slug} className="flex items-center justify-between gap-2">
                        <Label htmlFor={`pr-forme-price-${f.slug}`} className="min-w-0 break-words text-sm">{formatPokemonName(f.slug)}</Label>
                        <Input id={`pr-forme-price-${f.slug}`} name={`pr-forme-price-${f.slug}`} inputMode="numeric" className="min-h-11 w-20 shrink-0"
                          placeholder={String(f.cost)} value={value.prices[f.slug] ?? ''} onChange={e => setPrice(f.slug, e.target.value)} />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}
    </fieldset>
  )
}

/** The three power-rules for create-draft's League rules panel. */
export function PowerRulesFields({ value = DEFAULT_POWER_RULES, onChange, formatId, isAuction, customPool }: {
  value?: PowerRulesDraft
  onChange: (next: PowerRulesDraft) => void
  formatId: string
  isAuction: boolean
  customPool: boolean
}) {
  const pokemonNames = usePoolNames(customPool ? null : formatId)
  const set = (patch: Partial<PowerRulesDraft>) => onChange({ ...value, ...patch })
  return (
    <div className="space-y-5 border-t pt-4" data-power-rules>
      <TeraCaptainRulesEditor value={value.teraCaptains} onChange={teraCaptains => set({ teraCaptains })} pokemonNames={pokemonNames} />
      {formePricingAllowed({ isAuction, customPool })
        ? <FormePricingEditor value={value.formePricing} onChange={formePricing => set({ formePricing })} formatId={formatId} />
        : <p className="text-xs text-muted-foreground">Separate Mega / forme pricing needs a snake draft on a built-in pool{customPool ? '; your custom pool already prices each forme it lists' : ''}.</p>}
      <ComplexBansEditor value={value.complexBans} onChange={complexBans => set({ complexBans })} pokemonNames={pokemonNames} />
    </div>
  )
}
