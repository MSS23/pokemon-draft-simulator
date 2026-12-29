import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { pendingBudget, readClaimNote } from '@/lib/waiver-rules'
import { cn } from '@/lib/utils'
import type { Pick, WaiverClaim } from '@/types'
import { formatPokemonName } from '@/utils/pokemon'

const pts = (n: number) => `${n} ${n === 1 ? 'pt' : 'pts'}`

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
    <section className="rounded-xl border bg-card p-3 sm:p-4" aria-labelledby="pending-claims">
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
              const drop = dropName ? formatPokemonName(dropName) : 'a Pokémon'
              const firstName = first >= 0 && formatPokemonName(rows[first].claim.claimedPokemonName)
              return (
                <li key={claim.id} className="flex items-start gap-x-1.5 py-2 sm:gap-x-3">
                  <span className="w-3 pt-2.5 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                  <PokemonSprite pokemonId={claim.claimedPokemonId} pokemonName={claim.claimedPokemonName} className="h-8 w-8 shrink-0 object-contain sm:h-9 sm:w-9" />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="break-words"><span className="font-medium">{name}</span> for {drop}</p>
                    {(usesBudget || dropped) && <p className={cn('text-xs tabular-nums sm:text-sm', ok ? 'text-muted-foreground' : 'font-medium text-destructive')}>
                      {dropped ? 'The Pokémon to drop has left your roster. This claim will fail.'
                        : `${net > 0 ? `Costs ${pts(net)}` : net < 0 ? `Get back ${pts(-net)}` : 'Even swap'} · ${ok ? `${pts(after)} remaining` : `${pts(-after)} over budget`}`}
                    </p>}
                    {firstName && (
                      <details>
                        <summary className="flex min-h-11 w-fit cursor-pointer items-center gap-1 font-medium md:min-h-8">
                          Backup if {firstName} claim fails<ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        </summary>
                        <p className="pb-1 text-muted-foreground">Both claims drop {drop}, so this one goes through only if the {firstName} claim fails.</p>
                      </details>
                    )}
                  </div>
                  <Button variant="outline" className="min-h-11 shrink-0 max-sm:px-3" disabled={busyId === claim.id} onClick={() => onCancel(claim)} aria-label={`Cancel claim on ${name}`}>Cancel</Button>
                </li>
              )
            })}
          </ol>
        )}
      {usesBudget && rows.length > 1 && <p className="border-t pt-2 text-xs text-muted-foreground">Points remaining count every claim above as successful. A backup counts without the claim it backs up.</p>}
    </section>
  )
}
