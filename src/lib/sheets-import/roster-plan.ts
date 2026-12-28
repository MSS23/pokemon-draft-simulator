/**
 * Roster import plan: what Apply would write, derived only from the rosters
 * asked for and the picks that exist now. Additive and idempotent: a Pokémon
 * already on the team is left alone, one on another team is a conflict (never
 * moved), picks are never deleted, and each team's budget converges to
 * budget_per_team - sum(cost of its picks). Running the plan's writes and
 * planning again yields an empty plan.
 */

export interface ExistingPick { team_id: string; pokemon_id: string; pokemon_name: string; cost: number; pick_order: number }
export interface PlanTeam { id: string; name: string; budget_remaining: number | null }

export interface RosterRequest {
  teamId: string
  pokemon: { id: string; name: string; cost?: number }[]
}

export interface RosterPlan {
  inserts: { team_id: string; pokemon_id: string; pokemon_name: string; cost: number; tier_name: null; pick_order: number; round: number }[]
  alreadyOnTeam: { teamId: string; pokemonId: string; pokemonName: string }[]
  conflicts: { teamId: string; pokemonId: string; pokemonName: string; ownerTeamId: string; ownerTeamName: string }[]
  budgets: { teamId: string; teamName: string; before: number | null; after: number }[]
}

export function planRosterImport(
  state: {
    budgetPerTeam: number
    teams: PlanTeam[]
    picks: ExistingPick[]
    /** Pool price by pokemon_id, used when the sheet gives no points */
    poolCost: Map<string, number>
  },
  rosters: RosterRequest[],
): RosterPlan {
  const teamName = new Map(state.teams.map(t => [t.id, t.name]))
  const owner = new Map(state.picks.map(p => [p.pokemon_id, p.team_id]))
  let nextOrder = state.picks.reduce((max, p) => Math.max(max, p.pick_order), 0) + 1
  const plan: RosterPlan = { inserts: [], alreadyOnTeam: [], conflicts: [], budgets: [] }
  const spent = new Map<string, number>()
  for (const p of state.picks) spent.set(p.team_id, (spent.get(p.team_id) ?? 0) + p.cost)

  for (const roster of rosters) {
    for (const mon of roster.pokemon) {
      const ownerTeamId = owner.get(mon.id)
      if (ownerTeamId === roster.teamId) {
        plan.alreadyOnTeam.push({ teamId: roster.teamId, pokemonId: mon.id, pokemonName: mon.name })
      } else if (ownerTeamId) {
        plan.conflicts.push({ teamId: roster.teamId, pokemonId: mon.id, pokemonName: mon.name, ownerTeamId, ownerTeamName: teamName.get(ownerTeamId) ?? 'another team' })
      } else {
        const cost = mon.cost ?? state.poolCost.get(mon.id) ?? 0
        owner.set(mon.id, roster.teamId)
        spent.set(roster.teamId, (spent.get(roster.teamId) ?? 0) + cost)
        plan.inserts.push({ team_id: roster.teamId, pokemon_id: mon.id, pokemon_name: mon.name, cost, tier_name: null, pick_order: nextOrder++, round: 0 })
      }
    }
  }

  // Every requested team, not only those with inserts, so a crashed earlier Apply still converges.
  for (const teamId of new Set(rosters.map(r => r.teamId))) {
    const team = state.teams.find(t => t.id === teamId)
    const after = state.budgetPerTeam - (spent.get(teamId) ?? 0)
    if (team && team.budget_remaining !== after) {
      plan.budgets.push({ teamId, teamName: team.name, before: team.budget_remaining, after })
    }
  }
  return plan
}
