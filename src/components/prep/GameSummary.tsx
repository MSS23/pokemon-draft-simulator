import { MonLabel } from '@/components/league/prep/shared'
import type { PrepMon } from '@/lib/prep/types'
import type { Game } from './GameNotebook'

type OwnTeam = import('./OwnTeamPaste').OwnTeam

interface Props {
  own?: OwnTeam
  myItems?: Record<string,string>
  moves?: Record<string, string[]>
  items?: Record<string,string>
  mine: PrepMon[]
  theirs: PrepMon[]
  games: Game[]
}

function tally(entries: Game['mine'][string][]) {
  const known = entries.flatMap(e => e.kos === null ? [] : [e.kos])
  if (!known.length) return entries.length ? '?' : '—'
  return String(known.reduce((sum, n) => sum + n, 0)) + (known.length < entries.length ? '+' : '')
}

function LineupTable({ title, roster, rounds, items, own }: { own?: OwnTeam; items?: Record<string,string>; title: string; roster: PrepMon[]; rounds: Game['mine'][] }) {
  const ids = [...new Set(rounds.flatMap(round => Object.keys(round)))]
  return (
    <section className="min-w-0 rounded-xl border bg-card p-3">
      <h4 className="mb-2 font-semibold">{title}</h4>
      {!ids.length ? <p className="text-sm text-muted-foreground">No Pokémon recorded yet.</p> : (
        <table className="w-full table-fixed text-center text-sm tabular-nums">
          <caption className="sr-only">{title} roles and kills by game</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="text-left font-medium">Pokémon</th>
              {rounds.map((_, i) => <th scope="col" key={i} className="w-10 py-2 font-medium">G{i + 1}</th>)}
              <th scope="col" className="w-9 font-medium">KOs</th>
            </tr>
          </thead>
          <tbody>
            {ids.map(id => {
              const mon = roster.find(m => m.pickId === id)
              return (
                <tr key={id} className="border-t">
                  <th scope="row" className="py-2 text-left text-xs font-medium [overflow-wrap:anywhere] sm:text-sm">
                    {mon ? <MonLabel mon={mon} size="h-6 w-6" wrap /> : 'Former pick'}
                    {mon && <span className="block font-normal text-muted-foreground">{items?.[id] ?? own?.[id]?.item ?? mon.set?.item}</span>}
                    {own?.[id]?.spread && <details className="font-normal">
                      <summary className="cursor-pointer py-2 text-primary">Build</summary>
                      <p>{own[id].moves.join(' · ')}</p>
                      <p>{own[id].spread}</p>
                    </details>}
                  </th>
                  {rounds.map((round, i) => {
                    const entry = round[id]
                    return (
                      <td key={i} className="py-2">
                        {entry ? <>
                          <span className={entry.role === 'lead' ? 'block text-xs font-semibold text-primary' : 'block text-xs text-muted-foreground'}>
                            {entry.role === 'lead' ? 'Lead' : 'Back'}
                          </span>
                          {entry.kos ?? '?'}
                        </> : '—'}
                      </td>
                    )
                  })}
                  <td className="font-bold">{tally(rounds.flatMap(round => round[id] ? [round[id]] : []))}</td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t font-semibold">
              <th scope="row" className="pt-2 text-left">Kills</th>
              {rounds.map((round, i) => <td key={i} className="pt-2">{tally(Object.values(round))}</td>)}
              <td className="pt-2">{tally(rounds.flatMap(round => Object.values(round)))}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  )
}

export function GameSummary({ mine, theirs, games, items, moves, own, myItems }: Props) {
  return (
    <section aria-label="Matchup report" className="min-w-0 space-y-3">
      {moves && theirs.some(m => items?.[m.pickId] || moves[m.pickId]?.some(Boolean)) && (
        <section className="rounded-xl border bg-card p-3 text-sm">
          <h4 className="font-semibold">Opponent reveals</h4>
          {theirs.map(mon => {
            const known = [items?.[mon.pickId], ...(moves[mon.pickId] ?? [])].filter(Boolean)
            return known.length ? <div key={mon.pickId} className="mt-2 flex flex-wrap items-center gap-2 break-words">
              <MonLabel mon={mon} size="h-6 w-6" wrap />
              <span className="min-w-0 [overflow-wrap:anywhere]">{known.join(' · ')}</span>
            </div> : null
          })}
        </section>
      )}
      <p className="text-xs text-muted-foreground">Lead = starter · Back = backup · — = no entry · ? = unknown KOs · + = partial total</p>
      <div className="grid gap-3 lg:grid-cols-2">
        <LineupTable items={myItems ?? items} own={own} title="Your team" roster={mine} rounds={games.map(g => g.mine)} />
        <LineupTable items={items} title="Opponent" roster={theirs} rounds={games.map(g => g.theirs)} />
      </div>
      <div className="divide-y rounded-xl border bg-card px-3">
        {games.map((game, i) => (
          <section key={i} className="space-y-2 py-3 text-sm [overflow-wrap:anywhere]">
            <h4 className="flex justify-between gap-2 font-semibold">
              Game {i + 1}
              <span className="text-muted-foreground">{game.result === 'win' ? 'Win' : game.result === 'loss' ? 'Loss' : 'No result'}</span>
            </h4>
            {game.notes && <p className="whitespace-pre-wrap">{game.notes}</p>}
            {game.changes && <p className="whitespace-pre-wrap"><strong className="block text-xs text-muted-foreground">Adjustments</strong>{game.changes}</p>}
          </section>
        ))}
      </div>
    </section>
  )
}
