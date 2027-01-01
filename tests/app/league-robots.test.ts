import { beforeEach, expect, it, vi } from 'vitest'

/** Only public leagues are indexed; a private and a missing league cannot be told apart. */
const answer = vi.hoisted(() => ({ rows: [] as { id: string; drafts: { is_public: boolean } }[], error: null as null | { message: string } }))
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock('@/app/league/[id]/LeagueShell', () => ({ LeagueShell: () => null }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const want: Record<string, unknown> = {}
      const q = {
        select: () => q,
        eq: (col: string, value: unknown) => { want[col] = value; return q },
        maybeSingle: async () => ({
          data: answer.error ? null : answer.rows.find(r => r.id === want.id && (!('drafts.is_public' in want) || r.drafts.is_public === want['drafts.is_public'])) ?? null,
          error: answer.error,
        }),
      }
      return q
    },
  }),
}))

import { generateMetadata as league } from '@/app/league/[id]/layout'
import { generateMetadata as tournament } from '@/app/tournament/[id]/layout'

const PUBLIC = '11111111-1111-4111-8111-111111111111'
const PRIVATE = '22222222-2222-4222-8222-222222222222'
const MISSING = '33333333-3333-4333-8333-333333333333'
const hidden = { robots: { index: false, follow: false } }

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://x.supabase.co')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon')
  Object.assign(answer, { rows: [{ id: PUBLIC, drafts: { is_public: true } }, { id: PRIVATE, drafts: { is_public: false } }], error: null })
})

it.each([['league', league], ['tournament', tournament]])('%s: public is indexed; private, missing and malformed ids get one and the same answer', async (_, metadata) => {
  const of = (id: string) => metadata({ params: Promise.resolve({ id }) })
  expect(await of(PUBLIC)).toEqual({ robots: { index: true, follow: true } })
  for (const id of [PRIVATE, MISSING, 'nope']) expect(await of(id)).toEqual(hidden)
  answer.error = { message: 'timeout' }
  for (const id of [PUBLIC, PRIVATE, MISSING]) expect(await of(id)).toEqual(hidden)
})
