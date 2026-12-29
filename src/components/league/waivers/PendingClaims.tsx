import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { pendingBudget, readClaimNote } from '@/lib/waiver-rules'
import { cn } from '@/lib/utils'
import type { Pick, WaiverClaim } from '@/types'
import { formatPokemonName } from '@/utils/pokemon'

/** My waiting claims in the order they are tried: what I drop, what it costs and what is left. */
export function PendingClaims({ claims, roster, budget, usesBudget, costOf, weekly, busyId, onCancel }: {
  claims: WaiverClaim[]
  roster: Pick[]
  budget: number
  /** false = a tiered draft: claims cost no points. */
  usesBudget: boolean
  /** Price in the current pool; the price noted with the claim is used when the pool has none. */
  costOf: (pokemonId: string) => number | undefined
  weekly: boolean
  busyId: string | null
  onCancel: (claim: WaiverClaim) => void
}) {
  const rows = [...claims].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map(claim => {
    const note = readClaimNote(claim.notes)
    const drop = roster.find(p => p.id === claim.droppedPickId)
    return { claim, dropName: drop?.pokemonName ?? note?.drop, dropped: !drop, id: claim.id, cost: costOf(claim.claimedPokemonId) ?? note?.cost ?? 0, refund: drop ? drop.cost : null, dropId: drop?.id ?? null }
  })
  const impact = pendingBudget(budget, rows)
  return (
    <section className="rounded-xl border bg-card p-4" aria-labelledby="pending-claims">
      <h2 id="pending-claims" className="section-heading">Pending claims ({claims.length})</h2>
      {!weekly && claims.length > 0 && <p className="text-sm">This league now handles claims at once. Cancel these and claim again.</p>}
      {claims.length === 0
        ? <p className="py-2 text-sm text-muted-foreground">No claims waiting. Choose a free agent below to queue one.</p>
        : (
          <ol className="divide-y">
            {rows.map(({ claim, dropName, dropped }, i) => {
              const { net, after, ok, insteadOf } = impact.get(claim.id)!
              const first = rows.findIndex(r => r.id === insteadOf)
              const name = formatPokemonName(claim.claimedPokemonName)
              return (
                <li key={claim.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="w-4 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                  <PokemonSprite pokemonId={claim.claimedPokemonId} pokemonName={claim.claimedPokemonName} className="h-9 w-9 shrink-0 object-contain" />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="break-words font-medium">{name}</p>
                    <p className="break-words text-muted-foreground">Drop {dropName ? formatPokemonName(dropName) : 'a Pokémon'}</p>
                    {first >= 0 && (
                      <p className="break-words">
                        <span className="font-medium">Backup for claim {first + 1}.</span> Both drop the same Pokémon, so this one goes through only if your claim on {formatPokemonName(rows[first].claim.claimedPokemonName)} fails.
                      </p>
                    )}
                    {(usesBudget || dropped) && <p className={cn('tabular-nums', !ok && 'font-medium text-destructive')}>
                      {dropped ? 'The Pokémon to drop has left your roster. This claim will fail.'
                        : `${net > 0 ? `Costs ${net}` : net < 0 ? `Returns ${-net}` : 'Even swap, 0'} pts. ${ok ? `${after} left after it.` : `${-after} over budget.`}`}
                    </p>}
                  </div>
                  <Button variant="outline" className="min-h-11" disabled={busyId === claim.id} onClick={() => onCancel(claim)} aria-label={`Cancel claim on ${name}`}>Cancel</Button>
                </li>
              )
            })}
          </ol>
        )}
    </section>
  )
}
