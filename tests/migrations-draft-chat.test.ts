import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite, type Transaction } from '@electric-sql/pglite'

/**
 * Runs 054_draft_chat_ready in an in-memory Postgres (PGlite, nothing
 * persisted) on top of a minimal copy of the live chat_messages policies, then
 * checks the access matrix as each role. Supabase pieces the migration touches
 * (auth.jwt(), realtime.topic(), realtime.messages, supabase_realtime) are stubbed.
 */
const FILE = '20261129180000_draft_chat_ready.sql'
const sql = readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', FILE), 'utf8').replace(/\r\n/g, '\n')

const DRAFT = '11111111-1111-1111-1111-111111111111'
const PUBLIC_DRAFT = '22222222-2222-2222-2222-222222222222'
const TEAM = '33333333-3333-3333-3333-333333333333'

// Live state before 054: 030 SELECT, 046 INSERT, 025c UPDATE/DELETE.
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb $$;
  CREATE FUNCTION public.clerk_user_id() RETURNS text LANGUAGE sql STABLE
    AS $$ SELECT auth.jwt() ->> 'sub' $$;
  CREATE SCHEMA realtime;
  CREATE TABLE realtime.messages (id serial PRIMARY KEY, topic text);
  CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE
    AS $$ SELECT current_setting('realtime.topic', true) $$;
  ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
  CREATE TABLE _migrations (name text, description text, rollback_sql text);
  CREATE TABLE drafts (id uuid PRIMARY KEY, host_id text, status text, is_public boolean DEFAULT false, deleted_at timestamptz);
  CREATE TABLE participants (draft_id uuid, user_id text, team_id uuid, display_name text);
  CREATE TABLE chat_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    draft_id uuid NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    sender_id text NOT NULL,
    sender_name text NOT NULL,
    message text NOT NULL,
    message_type text DEFAULT 'text' CHECK (message_type IN ('text', 'system', 'announcement')),
    reactions jsonb DEFAULT '{}'::jsonb,
    mentions text[] DEFAULT '{}',
    is_pinned boolean DEFAULT false,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
  );
  ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
  CREATE POLICY chat_messages_select_visible ON chat_messages FOR SELECT USING (
    EXISTS (SELECT 1 FROM drafts d WHERE d.id = chat_messages.draft_id AND d.is_public AND d.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM participants p WHERE p.draft_id = chat_messages.draft_id AND p.user_id = clerk_user_id()));
  CREATE POLICY chat_messages_insert ON chat_messages FOR INSERT TO authenticated WITH CHECK (
    sender_id = clerk_user_id()
    AND EXISTS (SELECT 1 FROM participants p WHERE p.draft_id = chat_messages.draft_id AND p.user_id = clerk_user_id()));
  CREATE POLICY chat_messages_update_self ON chat_messages FOR UPDATE
    USING (sender_id = clerk_user_id()) WITH CHECK (sender_id = clerk_user_id());
  CREATE POLICY chat_messages_delete_self_or_host ON chat_messages FOR DELETE USING (
    sender_id = clerk_user_id()
    OR EXISTS (SELECT 1 FROM drafts d WHERE d.id = chat_messages.draft_id AND d.host_id = clerk_user_id()));
  GRANT USAGE ON SCHEMA public, auth, realtime TO anon, authenticated;
  GRANT ALL ON chat_messages TO anon, authenticated;
  GRANT SELECT ON drafts, participants, realtime.messages TO anon, authenticated;
  CREATE PUBLICATION supabase_realtime;

  INSERT INTO drafts VALUES
    ('${DRAFT}', 'host', 'active', false, NULL),
    ('${PUBLIC_DRAFT}', 'host', 'active', true, NULL);
  INSERT INTO participants VALUES
    ('${DRAFT}', 'player', '${TEAM}', 'Ash'),
    ('${DRAFT}', 'spectator', NULL, 'Watcher'),
    ('${PUBLIC_DRAFT}', 'player', '${TEAM}', 'Ash');
  INSERT INTO realtime.messages (topic) VALUES ('chat:${DRAFT}'), ('chat:${PUBLIC_DRAFT}');
`

type Who = { role: 'anon' | 'authenticated'; sub?: string }
const PLAYER: Who = { role: 'authenticated', sub: 'player' }
const HOST: Who = { role: 'authenticated', sub: 'host' } // host_id, no participants row
const SPECTATOR: Who = { role: 'authenticated', sub: 'spectator' }
const VIEWER: Who = { role: 'authenticated', sub: 'stranger' } // public-draft viewer, never joined
const ANON: Who = { role: 'anon' }

let db: PGlite

async function as<T>(who: Who, fn: (tx: Transaction) => Promise<T>, topic = ''): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`SET LOCAL ROLE ${who.role}`)
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)`,
      [who.sub ? JSON.stringify({ sub: who.sub }) : '', topic])
    return fn(tx)
  })
}

const send = (who: Who, message = 'hi', draft = DRAFT, extra: Record<string, unknown> = {}) =>
  as(who, (tx) => tx.query(
    `INSERT INTO chat_messages (draft_id, sender_id, sender_name, message, message_type, is_pinned)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING sender_name, message`,
    [draft, extra.sender_id ?? who.sub ?? 'anon', extra.sender_name ?? 'Client Name', message,
      extra.message_type ?? 'text', extra.is_pinned ?? false]))

const count = async (who: Who, draft = DRAFT) =>
  (await as(who, (tx) => tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_messages WHERE draft_id = $1`, [draft]))).rows[0].n

const canSeeTopic = async (who: Who, draft = DRAFT) =>
  (await as(who, (tx) => tx.query(`SELECT 1 FROM realtime.messages WHERE topic = $1`, [`chat:${draft}`]), `chat:${draft}`)).rows.length > 0

/** Seed rows past the trigger (session_replication_role = replica skips it). */
async function seed(sender: string, ages: string[], draft = DRAFT) {
  await db.exec(`SET session_replication_role = replica`)
  for (const age of ages) {
    await db.query(`INSERT INTO chat_messages (draft_id, sender_id, sender_name, message, created_at)
                    VALUES ($1, $2, 'x', 'old', now() - $3::interval)`, [draft, sender, age])
  }
  await db.exec(`SET session_replication_role = DEFAULT`)
}

/** Seed past sends into the rate-limit ledger (what the trigger counts). */
async function seedSends(sender: string, ages: string[], draft = DRAFT) {
  for (const age of ages) {
    await db.query(`INSERT INTO chat_rate_events (draft_id, sender_id, created_at) VALUES ($1, $2, now() - $3::interval)`,
      [draft, sender, age])
  }
}

const TERMINAL = [`status = 'completed'`, `status = 'cancelled'`, `status = 'deleted'`, `deleted_at = now()`]
const setDraft = (change: string) =>
  db.exec(`UPDATE drafts SET status = 'active', deleted_at = NULL WHERE id = '${DRAFT}'; UPDATE drafts SET ${change} WHERE id = '${DRAFT}'`)

beforeEach(async () => {
  db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(sql)
})

describe('054 draft chat: read access', () => {
  beforeEach(async () => {
    await seed('player', ['1 hour'])
    await seed('player', ['1 hour'], PUBLIC_DRAFT)
  })

  it('players and the host (no team) can read', async () => {
    expect(await count(PLAYER)).toBe(1)
    expect(await count(HOST)).toBe(1)
  })

  it('joined spectators, public-draft viewers and anon cannot read', async () => {
    expect(await count(SPECTATOR)).toBe(0)
    expect(await count(VIEWER, PUBLIC_DRAFT)).toBe(0)
    await expect(count(ANON, PUBLIC_DRAFT)).rejects.toThrow(/permission denied/)
  })
})

describe('054 draft chat: write access', () => {
  it('players and the host can send; the trigger snapshots the participant name and trims', async () => {
    const r = await send(PLAYER, '  hello  ')
    expect(r.rows[0]).toEqual({ sender_name: 'Ash', message: 'hello' })
    const h = await send(HOST, 'gl hf', DRAFT, { sender_name: 'Host' })
    expect(h.rows[0]).toEqual({ sender_name: 'Host', message: 'gl hf' })
  })

  it('spectators, viewers and anon cannot send', async () => {
    await expect(send(SPECTATOR)).rejects.toThrow(/row-level security/)
    await expect(send(VIEWER, 'hi', PUBLIC_DRAFT)).rejects.toThrow(/row-level security/)
    await expect(send(ANON)).rejects.toThrow(/permission denied/)
  })

  it('cannot send as someone else, non-text, or pinned', async () => {
    await expect(send(PLAYER, 'hi', DRAFT, { sender_id: 'host' })).rejects.toThrow(/row-level security/)
    await expect(send(PLAYER, 'hi', DRAFT, { message_type: 'system' })).rejects.toThrow(/row-level security/)
    await expect(send(PLAYER, 'hi', DRAFT, { is_pinned: true })).rejects.toThrow(/row-level security/)
  })

  it('enforces 1-280 characters after trimming', async () => {
    await expect(send(PLAYER, '   ')).rejects.toThrow(/chat_messages_length/)
    await expect(send(PLAYER, 'x'.repeat(281))).rejects.toThrow(/chat_messages_length/)
    await expect(send(PLAYER, 'x'.repeat(280))).resolves.toBeTruthy()
  })

  it('is read-only after the draft is completed, cancelled, deleted or soft-deleted', async () => {
    await seed('player', ['1 hour'])
    for (const change of TERMINAL) {
      await setDraft(change)
      await expect(send(PLAYER)).rejects.toThrow(/row-level security/)
      await expect(send(HOST)).rejects.toThrow(/row-level security/)
    }
    expect(await count(PLAYER)).toBe(1) // history still loads
  })

  it('allows sending in the lobby and while paused', async () => {
    await db.exec(`UPDATE drafts SET status = 'setup' WHERE id = '${DRAFT}'`)
    await expect(send(PLAYER)).resolves.toBeTruthy()
    await db.exec(`UPDATE drafts SET status = 'paused' WHERE id = '${DRAFT}'`)
    await expect(send(HOST)).resolves.toBeTruthy()
  })

  it('has no UPDATE path (no edits, keeps completed rooms read-only)', async () => {
    await seed('player', ['1 hour'])
    await expect(as(PLAYER, (tx) => tx.query(`UPDATE chat_messages SET message = 'edited'`))).rejects.toThrow(/permission denied/)
  })
})

describe('054 draft chat: delete', () => {
  beforeEach(async () => { await seed('player', ['1 hour']) })
  const del = async (who: Who) =>
    (await as(who, (tx) => tx.query(`DELETE FROM chat_messages WHERE draft_id = $1`, [DRAFT]))).affectedRows

  it('sender can delete their own message', async () => {
    expect(await del(PLAYER)).toBe(1)
  })

  it('host can delete any message', async () => {
    expect(await del(HOST)).toBe(1)
  })

  it('spectator cannot delete', async () => {
    expect(await del(SPECTATOR)).toBe(0)
  })

  for (const change of TERMINAL) {
    it(`nobody can delete once the room is read-only (${change})`, async () => {
      await setDraft(change)
      expect(await del(PLAYER)).toBe(0)
      expect(await del(HOST)).toBe(0)
      expect(await count(PLAYER)).toBe(1)
    })
  }

  it('deletes work again in the lobby and while paused', async () => {
    await setDraft(`status = 'paused'`)
    expect(await del(PLAYER)).toBe(1)
    await seed('player', ['1 hour'])
    await setDraft(`status = 'setup'`)
    expect(await del(HOST)).toBe(1)
  })
})

describe('054 draft chat: rate limit', () => {
  it('rejects a second message within 2 seconds with PT429', async () => {
    await send(PLAYER, 'one')
    const err = await send(PLAYER, 'two').catch((e: { code?: string; message: string }) => e)
    expect(err).toMatchObject({ code: 'PT429', message: "You're sending too fast." })
  })

  it('caps 30 messages per 5 minutes', async () => {
    await seedSends('player', Array.from({ length: 29 }, (_, i) => `${10 + i * 5} seconds`))
    await expect(send(PLAYER)).resolves.toBeTruthy()
    await db.exec(`UPDATE chat_rate_events SET created_at = created_at - interval '3 seconds'`)
    await expect(send(PLAYER)).rejects.toMatchObject({ code: 'PT429' })
  })

  it('sends older than 5 minutes no longer count', async () => {
    await seedSends('player', Array.from({ length: 30 }, () => '6 minutes'))
    await expect(send(PLAYER)).resolves.toBeTruthy()
  })

  it('send, delete, re-send: deleting does not free the 2-second slot', async () => {
    await send(PLAYER, 'one')
    expect((await as(PLAYER, (tx) => tx.query(`DELETE FROM chat_messages WHERE draft_id = $1`, [DRAFT]))).affectedRows).toBe(1)
    expect(await count(PLAYER)).toBe(0)
    await expect(send(PLAYER, 'two')).rejects.toMatchObject({ code: 'PT429' })
  })

  it('send, delete, re-send: deleting does not free the 30 / 5 min cap', async () => {
    // 30 sends in the last 5 minutes, all since deleted: chat_messages is empty.
    await seedSends('player', Array.from({ length: 30 }, (_, i) => `${3 + i * 5} seconds`))
    expect(await count(PLAYER)).toBe(0)
    await expect(send(PLAYER)).rejects.toMatchObject({ code: 'PT429' })
  })

  it('a rejected insert does not use up a slot', async () => {
    await expect(send(PLAYER, '   ')).rejects.toThrow(/chat_messages_length/)
    await expect(send(PLAYER, 'ok')).resolves.toBeTruthy()
  })

  it('clients cannot read or write the rate-limit ledger', async () => {
    await expect(as(PLAYER, (tx) => tx.query(`SELECT 1 FROM chat_rate_events`))).rejects.toThrow(/permission denied/)
    await expect(as(PLAYER, (tx) => tx.query(`DELETE FROM chat_rate_events`))).rejects.toThrow(/permission denied/)
    await expect(as(ANON, (tx) => tx.query(`SELECT 1 FROM chat_rate_events`))).rejects.toThrow(/permission denied/)
  })

  it('ignores a client-supplied created_at (no backdating around the limit)', async () => {
    await send(PLAYER, 'one')
    await expect(as(PLAYER, (tx) => tx.query(
      `INSERT INTO chat_messages (draft_id, sender_id, sender_name, message, created_at)
       VALUES ($1, 'player', 'x', 'two', now() - interval '1 day')`, [DRAFT]))).rejects.toMatchObject({ code: 'PT429' })
  })

  it('counts per sender, not per room', async () => {
    await send(PLAYER, 'one')
    await expect(send(HOST, 'two')).resolves.toBeTruthy()
  })
})

describe('054 draft chat: realtime topic chat:<uuid>', () => {
  it('players and the host can join', async () => {
    expect(await canSeeTopic(PLAYER)).toBe(true)
    expect(await canSeeTopic(HOST)).toBe(true)
  })

  it('spectators, public-draft viewers and anon cannot', async () => {
    expect(await canSeeTopic(SPECTATOR)).toBe(false)
    expect(await canSeeTopic(VIEWER, PUBLIC_DRAFT)).toBe(false)
    expect(await canSeeTopic(ANON, PUBLIC_DRAFT)).toBe(false)
  })

  it('adds no INSERT policy for the chat topic', async () => {
    const r = await db.query<{ cmd: string }>(
      `SELECT cmd FROM pg_policies WHERE schemaname = 'realtime' AND policyname = 'realtime_chat_select_p054'`)
    expect(r.rows).toEqual([{ cmd: 'SELECT' }])
    expect(sql).not.toMatch(/ON realtime\.messages\s+FOR INSERT/)
  })

  it('keeps chat_messages in the supabase_realtime publication', async () => {
    const r = await db.query(`SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'chat_messages'`)
    expect(r.rows).toHaveLength(1)
  })
})

describe('054 draft chat: static', () => {
  it('does not revive the legacy chat RPCs', () => {
    for (const fn of ['send_chat_message', 'add_message_reaction', 'remove_message_reaction', 'get_chat_messages']) {
      expect(sql).not.toContain(fn + '(')
    }
  })

  it('is idempotent', async () => {
    await expect(db.exec(sql)).resolves.toBeTruthy()
    expect((await db.query(`SELECT 1 FROM _migrations WHERE name = '054_draft_chat_ready'`)).rows).toHaveLength(1)
  })
})
