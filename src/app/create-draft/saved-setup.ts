import { getFormatById, isFormatOffered } from '@/lib/formats'
import { readLeagueRules } from '@/lib/league-rules/schema'
import { DEFAULT_TIER_CONFIG } from '@/lib/tier-utils'
import { inShapeOf } from '@/lib/unsent-input'
import { USAGE_PRICING_TEMPLATES } from '@/lib/usage-pricing-templates'
import type { TierDefinition } from '@/types'
import { DEFAULT_LEAGUE_RULES, type LeagueRulesState } from './league-rules'

/** Name of the unsent create-draft form in `unsent-input`. */
export const CREATE_FORM = 'create-draft'

export interface SavedSetup<Form> {
  step: number
  /** ?format= of the page it was made on; another link later asks for its own format. */
  formatParam: string | null
  formData: Form
  /** The password itself is never saved, so the host has to type it again. */
  hadPassword: boolean
  tierConfig: TierDefinition[]
  customPricing: Record<string, number> | null
  selectedTemplateId: string | null
  leagueRules: LeagueRulesState
}

/** A saved setup that is safe to show, or null. Every part that cannot be used falls back to its default. */
export function readSetup<Form extends { formatId: string; password: string; useCustomFormat: boolean }>(raw: unknown, initial: Form, formatParam: string | null): SavedSetup<Form> | null {
  if (!raw || typeof raw !== 'object') return null
  const saved = raw as Partial<Record<keyof SavedSetup<Form>, unknown>>
  const formData = { ...inShapeOf(initial, saved.formData), password: '' }
  const askedForAnother = !!formatParam && formatParam !== saved.formatParam
  if (askedForAnother || !getFormatById(formData.formatId) || !isFormatOffered(formData.formatId)) formData.formatId = initial.formatId
  const list = <T,>(value: unknown, row: T): T[] => (Array.isArray(value) ? value.map((v) => inShapeOf(row, v)) : [])
  const hadPool = !!saved.customPricing
  const pricing = !askedForAnother && saved.customPricing && typeof saved.customPricing === 'object' && Object.values(saved.customPricing).every(Number.isFinite)
    ? saved.customPricing as Record<string, number> : null
  // A link to another format asks for that format's pool: the custom one goes, with the tiers that came with it.
  if (askedForAnother) formData.useCustomFormat = false
  const tiers = askedForAnother && hadPool ? [] : list(saved.tierConfig, DEFAULT_TIER_CONFIG[0])
  const rules = inShapeOf(DEFAULT_LEAGUE_RULES, saved.leagueRules)
  const { teraCaptains, formePricing, complexBans } = readLeagueRules((saved.leagueRules as Partial<LeagueRulesState> | undefined)?.power)
  return {
    step: [0, 1, 2, 3].find((n) => n === saved.step) ?? 0,
    formatParam,
    formData,
    hadPassword: saved.hadPassword === true,
    tierConfig: tiers.length ? tiers : DEFAULT_TIER_CONFIG,
    customPricing: pricing,
    selectedTemplateId: USAGE_PRICING_TEMPLATES.find((t) => pricing && t.id === saved.selectedTemplateId)?.id ?? null,
    leagueRules: { ...rules, priceCaps: list(rules.priceCaps, { maxCount: '', minCost: '', maxCost: '' }), power: { teraCaptains, formePricing, complexBans } },
  }
}
