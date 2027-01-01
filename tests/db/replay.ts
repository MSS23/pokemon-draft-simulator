import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite, type Results } from '@electric-sql/pglite'

/** Replays supabase/migrations in an in-memory Postgres (PGlite, nothing persisted), so tests meet the real policies, triggers and grants. */
const DIR = path.join(__dirname, '..', '..', 'supabase', 'migrations')
export const migration = (file: string) => readFileSync(path.join(DIR, file), 'utf8')

/** What Supabase provides before the first migration, default privileges included: new objects are open to clients. */
const SUPABASE = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE supabase_auth_admin;
  CREATE SCHEMA auth; CREATE SCHEMA realtime; CREATE SCHEMA extensions; CREATE SCHEMA storage;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb);
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb $$;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT auth.jwt() ->> 'role' $$;
  CREATE TABLE realtime.messages (id bigint, topic text, extension text, payload jsonb);
  ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
  CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('realtime.topic', true) $$;
  GRANT USAGE ON SCHEMA public, auth, realtime, extensions TO anon, authenticated, service_role;
  CREATE PUBLICATION supabase_realtime;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
`

/** Every migration up to and including `last` (a file name prefix), in order. */
export async function replayMigrations(last: string): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(SUPABASE)
  const files = readdirSync(DIR).filter(f => f.endsWith('.sql')).sort()
  const end = files.findIndex(f => f.startsWith(last))
  if (end < 0) throw new Error(`No migration ${last}`)
  // PGlite ships no extensions; the migrations need none of their functions here.
  for (const f of files.slice(0, end + 1)) await db.exec(migration(f).replace(/CREATE EXTENSION[^;]*;/gi, ''))
  return db
}

/** One statement as PostgREST would run it: signed in as `user`, or as anon when null. */
export async function as<T = Record<string, unknown>>(db: PGlite, user: string | null, sql: string, params: unknown[] = []): Promise<Results<T>> {
  return db.transaction(async tx => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [user ? JSON.stringify({ sub: user, role: 'authenticated' }) : ''])
    await tx.exec(`SET LOCAL ROLE ${user ? 'authenticated' : 'anon'}`)
    return tx.query<T>(sql, params)
  }) as Promise<Results<T>>
}

export const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
