import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

/**
 * Runs 057_definer_caller_checks in an in-memory Postgres (PGlite, nothing
 * persisted) on top of the live definitions it replaces, then checks who may
 * call each function. Identity comes from request.jwt.claims, as in production.
 */
const sql = readFileSync(
  path.join(__dirname, '..', 'supabase', 'migrations', '20261130220200_definer_caller_checks.sql'),
  'utf8'
)

const LEAGUE = '11111111-1111-1111-1111-111111111111'
const DRAFT = '22222222-2222-2222-2222-222222222222'
const TEAM = '33333333-3333-3333-3333-333333333333'
const PICK = '44444444-4444-4444-4444-444444444444'

// Live state before 057 (prod definitions of the helper and the old functions).
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE FUNCTION public.clerk_user_id() RETURNS text LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub' $$;
  CREATE TABLE _migrations (name text, description text, rollback_sql text);
  CREATE TABLE drafts (id uuid PRIMARY KEY, host_id text);
  CREATE TABLE teams (id uuid PRIMARY KEY, draft_id uuid, owner_id text);
  CREATE TABLE leagues (id uuid PRIMARY KEY, draft_id uuid, settings jsonb DEFAULT '{}');
  CREATE TABLE league_teams (league_id uuid, team_id uuid);
  CREATE TABLE standings (league_id uuid, team_id uuid, wins int, losses int, draws int, points_for int, points_against int);
  CREATE TABLE team_pokemon_status (league_id uuid, team_id uuid, pick_id uuid,
    matches_played int DEFAULT 0, matches_won int DEFAULT 0, updated_at timestamptz);

  CREATE FUNCTION public.can_manage_league_results(p_league_id uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
  DECLARE v_caller TEXT := public.clerk_user_id(); v_role TEXT := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
  BEGIN
    IF v_caller IS NULL THEN RETURN v_role IS NULL OR v_role = 'service_role'; END IF;
    RETURN EXISTS (SELECT 1 FROM leagues l LEFT JOIN drafts d ON d.id = l.draft_id WHERE l.id = p_league_id AND ((l.settings->>'commissionerId') = v_caller OR d.host_id = v_caller OR EXISTS (SELECT 1 FROM teams t WHERE t.draft_id = l.draft_id AND t.owner_id = v_caller)));
  END; $f$;

  CREATE FUNCTION public.increment_pokemon_match_stats(p_pick_id uuid, p_won boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
  BEGIN UPDATE team_pokemon_status SET matches_played = matches_played + 1 WHERE pick_id = p_pick_id; END; $f$;
  CREATE FUNCTION public.initialize_league_standings(p_league_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
  BEGIN NULL; END; $f$;
  CREATE FUNCTION public.whoami() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $f$ SELECT public.clerk_user_id(); $f$;
  GRANT EXECUTE ON FUNCTION public.increment_pokemon_match_stats(uuid, boolean) TO authenticated, service_role;
  GRANT EXECUTE ON FUNCTION public.initialize_league_standings(uuid) TO authenticated, service_role;
  GRANT EXECUTE ON FUNCTION public.whoami() TO anon, authenticated, service_role;

  INSERT INTO drafts VALUES ('${DRAFT}', 'host_1');
  INSERT INTO teams VALUES ('${TEAM}', '${DRAFT}', 'owner_1');
  INSERT INTO leagues VALUES ('${LEAGUE}', '${DRAFT}', '{"commissionerId":"commish_1"}');
  INSERT INTO league_teams VALUES ('${LEAGUE}', '${TEAM}');
  INSERT INTO team_pokemon_status (league_id, team_id, pick_id) VALUES ('${LEAGUE}', '${TEAM}', '${PICK}');
`

const claims = (c: Record<string, string> | null) =>
  `SELECT set_config('request.jwt.claims', '${c ? JSON.stringify(c) : ''}', false)`

describe('057 definer caller checks', () => {
  let db: PGlite
  beforeEach(async () => {
    db = new PGlite()
    await db.exec(SCHEMA)
    await db.exec(sql)
  })

  const as = async (c: Record<string, string> | null, q: string) => {
    await db.query(claims(c))
    return db.query(q)
  }
  const played = async () =>
    (await db.query<{ matches_played: number; matches_won: number }>('SELECT matches_played, matches_won FROM team_pokemon_status')).rows[0]
  const standingsCount = async () =>
    (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM standings')).rows[0].n

  it('increment_pokemon_match_stats rejects a signed-in outsider with 42501', async () => {
    await expect(as({ sub: 'stranger', role: 'authenticated' }, `SELECT increment_pokemon_match_stats('${PICK}', true)`))
      .rejects.toMatchObject({ code: '42501' })
    expect(await played()).toEqual({ matches_played: 0, matches_won: 0 })
  })

  it.each(['owner_1', 'host_1', 'commish_1'])('increment_pokemon_match_stats allows league member %s', async (sub) => {
    await as({ sub, role: 'authenticated' }, `SELECT increment_pokemon_match_stats('${PICK}', true)`)
    expect(await played()).toEqual({ matches_played: 1, matches_won: 1 })
  })

  it('increment_pokemon_match_stats allows service_role and no-JWT internal callers', async () => {
    await as({ role: 'service_role' }, `SELECT increment_pokemon_match_stats('${PICK}', false)`)
    await as(null, `SELECT increment_pokemon_match_stats('${PICK}', true)`)
    expect(await played()).toEqual({ matches_played: 2, matches_won: 1 })
  })

  it('increment_pokemon_match_stats rejects a JWT with no sub that is not service_role', async () => {
    await expect(as({ role: 'anon' }, `SELECT increment_pokemon_match_stats('${PICK}', true)`))
      .rejects.toMatchObject({ code: '42501' })
  })

  it('initialize_league_standings rejects an outsider and seeds rows for the host', async () => {
    await expect(as({ sub: 'stranger', role: 'authenticated' }, `SELECT initialize_league_standings('${LEAGUE}')`))
      .rejects.toMatchObject({ code: '42501' })
    expect(await standingsCount()).toBe(0)
    await as({ sub: 'host_1', role: 'authenticated' }, `SELECT initialize_league_standings('${LEAGUE}')`)
    await as(null, `SELECT initialize_league_standings('${LEAGUE}')`) // trigger path, idempotent
    expect(await standingsCount()).toBe(1)
  })

  it('grants: whoami loses anon, the two RPCs keep authenticated and never anon', async () => {
    const priv = async (role: string, fn: string) =>
      (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${fn}', 'EXECUTE') AS ok`)).rows[0].ok
    expect(await priv('anon', 'public.whoami()')).toBe(false)
    expect(await priv('authenticated', 'public.whoami()')).toBe(true)
    expect(await priv('service_role', 'public.whoami()')).toBe(true)
    for (const fn of ['public.increment_pokemon_match_stats(uuid, boolean)', 'public.initialize_league_standings(uuid)']) {
      expect(await priv('anon', fn)).toBe(false)
      expect(await priv('authenticated', fn)).toBe(true)
      expect(await priv('service_role', fn)).toBe(true)
    }
  })

  it('still applies the security changes when _migrations is missing', async () => {
    const fresh = new PGlite()
    await fresh.exec(SCHEMA.replace('CREATE TABLE _migrations (name text, description text, rollback_sql text);', ''))
    await fresh.exec(sql)
    const ok = (await fresh.query<{ ok: boolean }>(`SELECT has_function_privilege('anon', 'public.whoami()', 'EXECUTE') AS ok`)).rows[0].ok
    expect(ok).toBe(false)
    await fresh.query(claims({ sub: 'stranger', role: 'authenticated' }))
    await expect(fresh.query(`SELECT initialize_league_standings('${LEAGUE}')`)).rejects.toMatchObject({ code: '42501' })
  })

  it('is idempotent', async () => {
    await db.exec(sql)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM _migrations WHERE name = '057_definer_caller_checks'`)).rows[0].n).toBe(1)
  })
})
