/**
 * Zod Validation Schemas
 *
 * Centralized request validation for all API routes.
 */

import { z } from 'zod'
import { isValidTimeZone, MAX_PICK_SECONDS, MIN_PICK_SECONDS } from '@/lib/draft-clock'
import { complexBansSchema, formePricingInputSchema, teraCaptainRulesSchema } from '@/lib/league-rules/schema'

// ============================================================================
// Shared Primitives
// ============================================================================

const uuidSchema = z.string().uuid()

/** 0 = off, else MIN_PICK_SECONDS..MAX_PICK_SECONDS (15 s to 24 h). */
const pickSecondsSchema = (field: string) => z.number().int().refine(
  (t) => t === 0 || (t >= MIN_PICK_SECONDS && t <= MAX_PICK_SECONDS),
  `${field} must be 0 or ${MIN_PICK_SECONDS}-${MAX_PICK_SECONDS} seconds`,
)

const hhmmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24 h)')

/** Night pause: the pick clock stops between start and end local time. */
export const quietHoursSchema = z.object({
  start: hhmmSchema,
  end: hhmmSchema,
  timeZone: z.string().max(64).refine(isValidTimeZone, 'Unknown time zone'),
}).refine((q) => q.start !== q.end, 'Quiet hours start and end must differ')

/** "Max maxCount Pokemon costing minCost..maxCost" (no maxCost = no upper bound). */
export const priceCapSchema = z.object({
  minCost: z.number().int().min(0).max(5000),
  maxCost: z.number().int().min(0).max(5000).nullish(),
  maxCount: z.number().int().min(0).max(30),
}).refine((c) => c.maxCost == null || c.maxCost >= c.minCost, 'Price cap max must be at least its min')

// ============================================================================
// API Route Schemas
// ============================================================================

/** POST /api/ai/analyze-team */
export const analyzeTeamSchema = z.object({
  teamId: uuidSchema,
  leagueId: uuidSchema,
})

/**
 * POST /api/draft/create. Mirrors the create-draft page payload: nullable
 * optionals (the page sends null), timeLimit 0 = no limit, up to 24 hours, and
 * unknown settings keys stripped rather than rejected. Range checks that need
 * cross-field context (pokemonPerTeam vs draftType, tier caps) stay in the route.
 */
export const createDraftRequestSchema = z.object({
  /** The browser's token for this attempt (src/lib/create-attempt.ts); absent from tabs opened before there was one. */
  attempt: z.uuid().nullish(),
  name: z.string().max(100).nullish(),
  hostName: z.string(),
  teamName: z.string(),
  settings: z.object({
    maxTeams: z.number().int(),
    draftType: z.enum(['tiered', 'points', 'auction']),
    timeLimit: pickSecondsSchema('timeLimit'),
    quietHours: quietHoursSchema.nullish(),
    timeoutAction: z.enum(['autopick', 'wishlist_then_skip']).nullish(),
    skipPenaltySeconds: pickSecondsSchema('skipPenaltySeconds').nullish(),
    priceCaps: z.array(priceCapSchema).max(10).nullish(),
    // Commissioner power-rules (src/lib/league-rules); absent = off.
    teraCaptains: teraCaptainRulesSchema.nullish(),
    formePricing: formePricingInputSchema.nullish(),
    complexBans: complexBansSchema.nullish(),
    pokemonPerTeam: z.number().int().nullish(),
    budgetPerTeam: z.number().int().nullish(),
    formatId: z.string().max(100).nullish(),
    scoringSystem: z.enum(['budget', 'tiered']).nullish(),
    tierConfig: z.object({ tiers: z.array(z.record(z.string(), z.unknown())) }).nullish(),
    createLeague: z.boolean().nullish(),
    splitIntoConferences: z.boolean().nullish(),
    // parseInt('') on the page becomes NaN, which JSON sends as null.
    leagueWeeks: z.number().int().min(1).max(52).nullish(),
    // Where the league battles; the league made from the draft inherits it.
    matchPlatform: z.enum(['showdown', 'switch', 'both']).nullish(),
  }),
  isPublic: z.boolean().nullish(),
  description: z.string().max(500).nullish(),
  tags: z.array(z.string().max(30)).max(10).nullish(),
  // bcrypt only hashes the first 72 bytes.
  password: z.string().min(1).max(72).nullish(),
  customFormat: z.object({
    name: z.string().min(1).max(100),
    description: z.string().max(500),
    pokemonPricing: z.record(z.string(), z.number()),
  }).nullish(),
})

/** POST /api/feedback */
export const feedbackSchema = z.object({
  category: z.enum(['bug', 'feature', 'improvement', 'other']),
  title: z.string().min(1).max(200).trim(),
  description: z.string().min(1).max(2000).trim(),
  contact: z.string().max(100).trim().optional(),
})

// ============================================================================
// Validation Helper
// ============================================================================

/**
 * Parse and validate a request body against a Zod schema.
 * Returns { success: true, data } or { success: false, error } with formatted message.
 */
export function validateRequestBody<T>(
  schema: z.ZodType<T>,
  body: unknown
): { success: true; data: T } | { success: false; error: string } {
  const result = schema.safeParse(body)
  if (result.success) {
    return { success: true, data: result.data }
  }

  const messages = result.error.issues.map(
    (issue) => `${issue.path.join('.')}: ${issue.message}`
  )
  return { success: false, error: `Validation failed: ${messages.join('; ')}` }
}
