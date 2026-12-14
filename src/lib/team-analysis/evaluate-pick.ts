/**
 * "If I pick this" preview: how a candidate changes the team's defence verdicts,
 * roles, points and speed order.
 */
import type { Pokemon } from '@/types'
import type { PrepData } from '@/lib/prep/types'
import { FLAG_CATEGORIES } from '@/lib/prep/flags'
import type { PokemonTypeName } from '@/utils/type-effectiveness'
import { defenceMatrix, type MatrixRow } from './matrix'
import { ROLE_COPY, roleCoverage } from './roles'

export interface PickEvaluation {
  /** Types whose team verdict gets worse (resist -> ntrl/weak, ntrl -> weak). */
  addsWeak: PokemonTypeName[]
  /** Types whose team verdict goes from weak to ntrl or resist. */
  fixesWeak: PokemonTypeName[]
  /** Holes (3+ weak, more weak than resist) the pick creates. */
  newHoles: PokemonTypeName[]
  /** Role titles (ROLE_COPY) the team lacks and the candidate fills; empty without prep data. */
  rolesGained: string[]
  /**
   * Core roles the team already has that the candidate adds another member to (count = members after),
   * fewest first; Protect is left out (nearly everyone learns it). Empty without prep data.
   */
  rolesDeepened: Array<{ title: string; count: number }>
  /** budgetLeft - candidate.cost, or null without a points budget. */
  pointsLeftAfter: number | null
  /** 1 = fastest by base Speed; ties rank the candidate above equals. */
  speedRank: { rank: number; of: number }
}

/** Core roles worth a "adds a 3rd Pokemon with ..." line (Protect is too common to mention). */
const DEEPEN_ROLES = ['speed', 'fakeout', 'redirect', 'priority', 'pivot']

const SCORE: Record<MatrixRow['verdict'], number> = { resist: 0, ntrl: 1, weak: 2 }

export function evaluatePick(
  roster: Pokemon[],
  candidate: Pokemon,
  ctx: { budgetLeft: number | null; prep?: PrepData | null },
): PickEvaluation {
  const before = defenceMatrix(roster)
  const after = defenceMatrix([...roster, candidate])
  const addsWeak: PokemonTypeName[] = []
  const fixesWeak: PokemonTypeName[] = []
  const newHoles: PokemonTypeName[] = []
  after.forEach((row, i) => {
    const old = before[i]
    if (SCORE[row.verdict] > SCORE[old.verdict]) addsWeak.push(row.type)
    if (old.verdict === 'weak' && row.verdict !== 'weak') fixesWeak.push(row.type)
    if (row.hole && !old.hole) newHoles.push(row.type)
  })

  let rolesGained: string[] = []
  let rolesDeepened: Array<{ title: string; count: number }> = []
  if (ctx.prep) {
    const missingBefore = roleCoverage(roster, ctx.prep).missing
    const missingAfter = new Set(roleCoverage([...roster, candidate], ctx.prep).missing.map(m => m.category))
    rolesGained = missingBefore.filter(m => !missingAfter.has(m.category)).map(m => ROLE_COPY[m.category]?.title ?? m.label)
    const had = new Set(FLAG_CATEGORIES.map(c => c.id).filter(id => !missingBefore.some(m => m.category === id)))
    const team = [...roster, candidate]
    const rows = roleCoverage(team, ctx.prep).rows
    rolesDeepened = DEEPEN_ROLES.filter(id => had.has(id))
      .map(id => {
        const who = new Set(rows.filter(r => r.category === id).flatMap(r => r.learners))
        return { id, title: ROLE_COPY[id].title, count: who.size, adds: who.has(candidate.name) && !roster.some(p => p.name === candidate.name) }
      })
      .filter(r => r.adds)
      .sort((a, b) => a.count - b.count)
      .map(({ title, count }) => ({ title, count }))
  }

  const speed = candidate.stats.speed
  return {
    addsWeak,
    fixesWeak,
    newHoles,
    rolesGained,
    rolesDeepened,
    pointsLeftAfter: ctx.budgetLeft == null ? null : ctx.budgetLeft - candidate.cost,
    speedRank: { rank: roster.filter(p => p.stats.speed > speed).length + 1, of: roster.length + 1 },
  }
}
