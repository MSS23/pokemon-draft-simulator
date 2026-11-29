import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Static checks on the Batch 1 migrations (not applied anywhere yet). The live
 * policy behaviour is verified on staging per the comments in each file.
 */
// Normalise CRLF: a Windows checkout (core.autocrlf) rewrites the SQL files.
const read = (f: string) =>
  readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', f), 'utf8').replace(/\r\n/g, '\n')

describe('20261129120000_realtime_auction_live_insert (L2)', () => {
  const sql = read('20261129120000_realtime_auction_live_insert.sql')
  const insertPolicy = sql.slice(sql.indexOf('CREATE POLICY realtime_draft_insert_p029'), sql.indexOf('END\n$realtime$'))

  it('adds auction-live to the participant INSERT policy for authenticated only', () => {
    expect(insertPolicy).toMatch(/FOR INSERT TO authenticated\n/)
    expect(insertPolicy).toContain("'auction-live'")
    expect(insertPolicy).toContain('p.user_id = (SELECT public.clerk_user_id())')
    expect(insertPolicy).not.toMatch(/\banon\b/)
    expect(insertPolicy).not.toMatch(/WITH CHECK \(\s*true\s*\)/)
  })

  it('limits auction-live INSERT to team owners and the host, not joined spectators', () => {
    const branch = insertPolicy.slice(insertPolicy.indexOf("= 'auction-live')"), insertPolicy.indexOf("= 'ping')"))
    expect(branch).toContain('p.team_id IS NOT NULL')
    expect(branch).toContain('d.host_id = (SELECT public.clerk_user_id())')
    // The broad participant branch (spectators included) must not list auction-live.
    const broad = insertPolicy.match(/ARRAY\[([^\]]*)\]/)?.[1]
    expect(broad).not.toContain('auction-live')
  })

  it('does not touch the spectator SELECT-only policy', () => {
    expect(sql).not.toContain('CREATE POLICY realtime_draft_spectate_select_p044')
  })
})

describe('20261129120100_user_profiles_update_grants (L9)', () => {
  const sql = read('20261129120100_user_profiles_update_grants.sql')
  const grant = sql.match(/GRANT UPDATE \(([^)]*)\)\s+ON public\.user_profiles TO authenticated;/)

  it('grants exactly the settings-page columns', () => {
    expect(grant?.[1].split(',').map(s => s.trim()).sort()).toEqual(
      ['favorite_pokemon', 'nationality', 'twitch_channel', 'twitter_profile', 'username'])
  })

  it('never grants privileged columns', () => {
    const statements = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    for (const col of ['is_admin', 'is_verified', 'email', 'stats', 'total_drafts']) {
      expect(statements.split('INSERT INTO public._migrations')[0]).not.toContain(col)
    }
  })
})
