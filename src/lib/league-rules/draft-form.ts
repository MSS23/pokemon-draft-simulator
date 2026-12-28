/**
 * Power-rules in the create-draft form: the editable state, what POST /api/draft/create gets
 * (nothing when a rule is off, so a draft behaves as before) and the review-step summary.
 */
import { describeBan } from './legality'
import {
  FORME_PRICING_SHARED, TERA_CAPTAINS_OFF,
  type ComplexBan, type FormePricing, type TeraCaptainRules,
} from './schema'

export type FormePricingDraft = Pick<FormePricing, 'mode' | 'exclusive' | 'prices'>

export interface PowerRulesDraft {
  teraCaptains: TeraCaptainRules
  formePricing: FormePricingDraft
  complexBans: ComplexBan[]
}

export const DEFAULT_POWER_RULES: PowerRulesDraft = {
  teraCaptains: TERA_CAPTAINS_OFF,
  formePricing: { mode: FORME_PRICING_SHARED.mode, exclusive: true, prices: {} },
  complexBans: [],
}

/** Separate forme pricing needs a snake draft on a built-in pool. */
export const formePricingAllowed = (opts: { isAuction: boolean; customPool: boolean }) => !opts.isAuction && !opts.customPool

export function powerRulesPayload(draft: PowerRulesDraft, opts: { isAuction: boolean; customPool: boolean }): {
  teraCaptains?: TeraCaptainRules
  formePricing?: FormePricingDraft
  complexBans?: ComplexBan[]
} {
  const out: ReturnType<typeof powerRulesPayload> = {}
  if (draft.teraCaptains.enabled) out.teraCaptains = draft.teraCaptains
  if (draft.formePricing.mode === 'separate' && formePricingAllowed(opts)) out.formePricing = draft.formePricing
  if (draft.complexBans.length) out.complexBans = draft.complexBans
  return out
}

/** One line per rule that is on, for the review step. */
export function powerRulesSummary(draft: PowerRulesDraft, opts: { isAuction: boolean; customPool: boolean }): string[] {
  const p = powerRulesPayload(draft, opts)
  const lines: string[] = []
  if (p.teraCaptains) {
    const t = p.teraCaptains
    const caps = [t.maxCombinedPoints != null && `${t.maxCombinedPoints} pts combined`, t.maxPointsEach != null && `${t.maxPointsEach} pts each`].filter(Boolean)
    lines.push(`Tera Captains: ${t.captainsPerTeam} per team${caps.length ? ` (${caps.join(', ')})` : ''}`)
  }
  if (p.formePricing) {
    const priced = Object.keys(p.formePricing.prices).length
    lines.push(`Megas and formes priced separately${p.formePricing.exclusive ? ', one per species' : ''}${priced ? `; ${priced} custom price${priced === 1 ? '' : 's'}` : ''}`)
  }
  for (const ban of p.complexBans ?? []) lines.push(describeBan(ban))
  return lines
}
