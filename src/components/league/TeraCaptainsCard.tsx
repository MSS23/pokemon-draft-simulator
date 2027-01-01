'use client'

/**
 * Tera Captains on a league team page: the declared captains for everyone, and for the team's
 * coach a picker (roster with points, running total, ineligible Pokémon disabled with the reason,
 * inline checks) that saves through PUT /api/draft/[id]/tera-captains. Hidden when the league
 * has no Tera Captains rule.
 */
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Crown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { leagueRulesQueryKey, useLeagueRules } from '@/hooks/useLeagueRules'
import { captainIneligibleReason, captainsHeadline, checkCaptains } from '@/lib/league-rules/tera-captains'
import { friendlyError } from '@/lib/friendly-error'
import { formatPokemonName } from '@/utils/pokemon'

export function TeraCaptainsCard({ draftId, teamId, picks, isOwner }: {
  draftId: string | null | undefined
  teamId: string
  picks: Array<{ id: string; pokemonName: string; cost: number }>
  isOwner: boolean
}) {
  const { rules } = useLeagueRules(draftId)
  const queryClient = useQueryClient()
  const tera = rules.teraCaptains
  const declared = rules.teraCaptainDeclarations[teamId]?.pickIds ?? []
  const [chosen, setChosen] = useState<string[] | null>(null)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const roster = useMemo(() => picks.map(p => ({ id: p.id, name: p.pokemonName, cost: p.cost ?? 0 })), [picks])
  // A captain traded or dropped since the declaration has no row to untick, so it leaves the selection by itself.
  const selection = (chosen ?? declared).filter(id => roster.some(m => m.id === id))
  const check = checkCaptains(tera, roster, selection)
  const closed = !!tera.declarationDeadline && Date.now() > Date.parse(tera.declarationDeadline)
  if (!tera.enabled || !draftId) return null

  const captains = roster.filter(m => declared.includes(m.id))
  const toggle = (id: string) => {
    setMessage('')
    setChosen(selection.includes(id) ? selection.filter(x => x !== id) : [...selection, id])
  }
  const save = async () => {
    setSaving(true)
    setMessage('')
    try {
      const res = await fetch(`/api/draft/${draftId}/tera-captains`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId, pickIds: selection }),
      })
      const body = await res.json().catch(() => ({})) as { error?: string }
      if (!res.ok) throw new Error(body.error || 'Could not save your Tera Captains.')
      setChosen(null)
      setMessage('Tera Captains saved.')
      await queryClient.invalidateQueries({ queryKey: leagueRulesQueryKey(draftId) })
    } catch (err) {
      setMessage(friendlyError(err, 'Could not save your Tera Captains.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card data-tera-captains>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Crown className="h-4 w-4 text-primary" aria-hidden="true" /> Tera Captains</CardTitle>
        <CardDescription>
          {isOwner && !closed ? `${captainsHeadline(tera)}. Only captains may Terastallize.` : 'Only these Pokémon may Terastallize.'}
          {tera.declarationDeadline && ` ${closed ? 'Declarations closed' : 'Deadline'} ${new Date(tera.declarationDeadline).toLocaleString()}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {captains.length > 0 ? (
          <ul className="flex flex-wrap gap-2" aria-label="Declared Tera Captains">
            {captains.map(m => (
              <li key={m.id} className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-sm font-medium">
                <Crown className="h-3.5 w-3.5" aria-hidden="true" /> {formatPokemonName(m.name)}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">No captains declared yet.</p>}

        {isOwner && !closed && (
          <div className="space-y-2">
            <ul className="divide-y rounded-lg border">
              {roster.map(m => {
                const reason = captainIneligibleReason(tera, m)
                const id = `captain-${m.id}`
                return (
                  <li key={m.id} className="flex items-center gap-3 px-3">
                    <input type="checkbox" id={id} name={id} className="h-4 w-4" disabled={!!reason && !selection.includes(m.id)}
                      checked={selection.includes(m.id)} onChange={() => toggle(m.id)} />
                    <label htmlFor={id} className="flex min-h-11 flex-1 cursor-pointer items-center justify-between gap-2 py-1 text-sm">
                      <span className="min-w-0 break-words">
                        {formatPokemonName(m.name)}
                        {reason && <span className="block text-xs text-muted-foreground">{reason}</span>}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{m.cost} pts</span>
                    </label>
                  </li>
                )
              })}
            </ul>
            <p className="text-sm tabular-nums" aria-live="polite">
              {selection.length} of {tera.captainsPerTeam} chosen · {check.total}{tera.maxCombinedPoints != null ? ` / ${tera.maxCombinedPoints}` : ''} pts
            </p>
            {chosen && check.errors.length > 0 && (
              <ul className="space-y-0.5 text-sm text-destructive">{check.errors.map(e => <li key={e}>{e}</li>)}</ul>
            )}
            <Button type="button" className="min-h-11" disabled={!chosen || check.errors.length > 0 || saving} onClick={() => void save()}>
              {saving ? 'Saving…' : declared.length ? 'Update captains' : 'Declare captains'}
            </Button>
          </div>
        )}
        <p role="status" className="text-sm">{message}</p>
      </CardContent>
    </Card>
  )
}
