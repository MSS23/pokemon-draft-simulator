'use client'

import { useState } from 'react'
import { normalizePokemonName } from '@/lib/pokemon-key'
import { getPokemonSpriteUrl } from '@/utils/pokemon'

export interface PoolTier { cost: number; list: Array<{ id: string; name: string }> }

/** The legal pool grouped by price, with a name filter. Every row is in the server HTML. */
export function FormatPoolSearch({ tiers }: { tiers: PoolTier[] }) {
  const [query, setQuery] = useState('')
  const typed = query.trim()
  const q = normalizePokemonName(typed)
  const shown = tiers
    .map(tier => ({ ...tier, list: typed ? tier.list.filter(p => q && normalizePokemonName(p.name).includes(q)) : tier.list }))
    .filter(tier => tier.list.length)
  const count = shown.reduce((n, tier) => n + tier.list.length, 0)
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="format-pool-search" className="sr-only">Search legal Pokémon</label>
        <input id="format-pool-search" name="q" type="search" value={query} onChange={e => setQuery(e.target.value)}
          placeholder="Search Pokémon" autoComplete="off"
          className="h-11 w-full max-w-xs rounded-md border bg-background px-3 text-base sm:text-sm" />
        <p className="text-sm text-muted-foreground" aria-live="polite">{typed ? `${count} match${count === 1 ? '' : 'es'}` : ''}</p>
      </div>
      {shown.length === 0 && <p className="text-sm text-muted-foreground">No legal Pokémon match “{query}”.</p>}
      {shown.map((tier) => (
        <div key={tier.cost} className="space-y-2">
          <h3 className="font-medium">
            {tier.cost} {tier.cost === 1 ? 'point' : 'points'}{' '}
            <span className="text-sm text-muted-foreground">({tier.list.length})</span>
          </h3>
          <ul className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
            {tier.list.map((p) => (
              <li key={p.id} className="flex items-center gap-2 text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element -- static list, small sprites */}
                <img src={getPokemonSpriteUrl(p.id)} alt="" width={40} height={40} loading="lazy" decoding="async" className="h-10 w-10 object-contain" />
                <span>{p.name}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  )
}
