import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const root = path.join(__dirname, '..')
const read = (f: string) => readFileSync(path.join(root, f), 'utf8')
const sql = read('supabase/migrations/20261211120000_host_skip_and_rollback_cleanup.sql')
const service = read('src/lib/draft-picks-service.ts')

const fnBody = (src: string, signature: string) => {
  const start = src.indexOf(signature)
  expect(start).toBeGreaterThan(-1)
  return src.slice(start, src.indexOf('\n}\n', start))
}

describe('host Skip runs on the server (regression: room left live with nobody on the clock)', () => {
  const advanceTurn = fnBody(service, 'export async function advanceTurn(')

  it('calls host_skip_turn and never writes current_turn from the client', () => {
    expect(advanceTurn).toContain("'host_skip_turn'")
    expect(advanceTurn).not.toMatch(/\.update\(/)
  })

  it('host_skip_turn checks the caller is the host and is not callable by anon', () => {
    expect(sql).toMatch(/v_draft\.host_id IS DISTINCT FROM public\.clerk_user_id\(\)/)
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.host_skip_turn\(uuid\) FROM PUBLIC, anon/)
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.host_skip_turn\(uuid\) TO authenticated/)
  })

  it('records an owed pick in wishlist_then_skip drafts, plain advance otherwise', () => {
    expect(sql).toMatch(/timeoutAction' = 'wishlist_then_skip'[\s\S]*system_timeout_skip\(p_draft_id, v_draft\.current_turn\)[\s\S]*ELSE[\s\S]*system_advance_turn\(p_draft_id, v_draft\.current_turn\)/)
  })
})

describe('undo is reachable (regression: gated on settings.allowUndos, which nothing ever wrote)', () => {
  it('client gates on the drafts.allow_undos column, like undo_last_pick', () => {
    expect(service).not.toContain('settings?.allowUndos')
    expect(fnBody(service, 'export async function undoLastPick(')).toContain('allow_undos === false')
    const page = read('src/app/draft/[id]/page.tsx')
    expect(page).not.toContain("settings?.allowUndos === true")
    expect(page).toContain('allow_undos !== false')
  })
})

describe('undo and reset clear skip state', () => {
  it('reset to setup removes every owed pick and pending penalty', () => {
    expect(sql).toMatch(/NEW\.status = 'setup' AND OLD\.status IS DISTINCT FROM 'setup'[\s\S]*DELETE FROM public\.draft_owed_picks WHERE draft_id = NEW\.id;/)
  })
  it('a turn rollback removes owed picks from the rolled-back turns only', () => {
    expect(sql).toMatch(/NEW\.current_turn < OLD\.current_turn[\s\S]*skipped_turn >= NEW\.current_turn/)
  })
  it('a deleted pick returns to every queue of that draft', () => {
    expect(sql).toMatch(/AFTER DELETE ON public\.picks[\s\S]*picks_requeue_wishlist/)
    expect(sql).toMatch(/SET is_available = true\s+WHERE draft_id = OLD\.draft_id AND pokemon_id = OLD\.pokemon_id/)
  })
})

describe('"Not your turn" toast', () => {
  it('matches the server message case-insensitively', () => {
    expect(read('src/hooks/useDraftActions.ts')).toContain("errorMessage.toLowerCase().includes('not your turn')")
  })
})
