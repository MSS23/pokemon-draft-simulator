/**
 * Commissioner power-rules stored in drafts.settings: Tera Captains, separate
 * Mega / forme pricing and complex bans. Every rule is off when its key is
 * absent or invalid, so older drafts read exactly as before.
 *
 * Writes go through POST /api/draft/create and PUT /api/draft/[id]/rules
 * (zod-validated, service role); coaches declare captains through
 * PUT /api/draft/[id]/tera-captains. Readers call readLeagueRules().
 */
import { z } from 'zod'

/** Tera types a commissioner can ban (Stellar included). */
export const TERA_TYPE_NAMES = [
  'Bug', 'Dark', 'Dragon', 'Electric', 'Fairy', 'Fighting', 'Fire', 'Flying', 'Ghost', 'Grass',
  'Ground', 'Ice', 'Normal', 'Poison', 'Psychic', 'Rock', 'Steel', 'Stellar', 'Water',
] as const

const ruleName = z.string().trim().min(1).max(60)
const points = z.number().int().min(0).max(5000)

export const teraCaptainRulesSchema = z.object({
  enabled: z.boolean(),
  captainsPerTeam: z.number().int().min(1).max(6).default(2),
  /** Most points the captains may cost together; null = no cap. */
  maxCombinedPoints: points.nullable().default(25),
  /** Most points one captain may cost; null = no cap. */
  maxPointsEach: points.nullable().default(null),
  /** Pokemon that may not be captains (still draftable). */
  ineligiblePokemon: z.array(ruleName).max(200).default([]),
  /** Types nobody may Terastallize into. */
  teraBannedTypes: z.array(z.enum(TERA_TYPE_NAMES)).max(TERA_TYPE_NAMES.length).default([]),
  /** Pokemon that may not Terastallize at all, captain or not. */
  teraBannedPokemon: z.array(ruleName).max(200).default([]),
  /** After this instant coaches can no longer change their captains; null = always open. */
  declarationDeadline: z.iso.datetime({ offset: true }).nullable().default(null),
})
export type TeraCaptainRules = z.infer<typeof teraCaptainRulesSchema>

/** What the commissioner sends. `groups` is computed by the server at draft creation. */
export const formePricingInputSchema = z.object({
  mode: z.enum(['shared', 'separate']),
  /** One forme per species: drafting Mega Charizard X takes Charizard and Mega Charizard Y out of the pool. */
  exclusive: z.boolean().default(true),
  /** Price per forme slug ("charizard-mega-x"); a forme without one costs what the format prices it at. */
  prices: z.record(z.string().trim().min(1).max(60), points).default({}),
})
export const formePricingSchema = formePricingInputSchema.extend({
  /** Draft id -> species slug, for every species that has a forme in the pool and its formes. */
  groups: z.record(z.string().max(12), z.string().max(60)).default({}),
})
export type FormePricing = z.infer<typeof formePricingSchema>

export const BAN_TARGETS = ['move', 'ability', 'item', 'tera'] as const
export type BanTarget = typeof BAN_TARGETS[number]

export const complexBanSchema = z.object({
  id: z.string().trim().min(1).max(40),
  scope: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('all') }),
    z.object({ kind: z.literal('pokemon'), names: z.array(ruleName).min(1).max(50) }),
  ]),
  target: z.enum(BAN_TARGETS),
  /** Move, ability or item names, or Tera types. */
  values: z.array(ruleName).min(1).max(50),
  note: z.string().trim().max(200).optional(),
})
export const complexBansSchema = z.array(complexBanSchema).max(100)
export type ComplexBan = z.infer<typeof complexBanSchema>

export const teraDeclarationSchema = z.object({
  pickIds: z.array(z.string().max(64)).max(6),
  declaredAt: z.string().max(40),
})
export type TeraDeclaration = z.infer<typeof teraDeclarationSchema>

export interface LeagueRules {
  teraCaptains: TeraCaptainRules
  formePricing: FormePricing
  complexBans: ComplexBan[]
  /** teamId -> that team's declared captains. */
  teraCaptainDeclarations: Record<string, TeraDeclaration>
}

export const TERA_CAPTAINS_OFF: TeraCaptainRules = teraCaptainRulesSchema.parse({ enabled: false })
export const FORME_PRICING_SHARED: FormePricing = formePricingSchema.parse({ mode: 'shared', exclusive: false })

function parseOr<T>(schema: z.ZodType<T>, value: unknown, fallback: T): T {
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : fallback
}

/** Typed power-rules from drafts.settings; each rule off when its key is missing or malformed. */
export function readLeagueRules(settings: unknown): LeagueRules {
  const s = (settings && typeof settings === 'object' ? settings : {}) as Record<string, unknown>
  const declarations: Record<string, TeraDeclaration> = {}
  if (s.teraCaptainDeclarations && typeof s.teraCaptainDeclarations === 'object') {
    for (const [teamId, raw] of Object.entries(s.teraCaptainDeclarations as Record<string, unknown>)) {
      const parsed = teraDeclarationSchema.safeParse(raw)
      if (parsed.success) declarations[teamId] = parsed.data
    }
  }
  return {
    teraCaptains: parseOr(teraCaptainRulesSchema, s.teraCaptains, TERA_CAPTAINS_OFF),
    formePricing: parseOr(formePricingSchema, s.formePricing, FORME_PRICING_SHARED),
    complexBans: parseOr(complexBansSchema, s.complexBans, []),
    teraCaptainDeclarations: declarations,
  }
}
