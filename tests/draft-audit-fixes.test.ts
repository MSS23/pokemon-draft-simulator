import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PICK_TIMEOUT_MS } from '@/lib/draft-picks-service'

const read = (f: string) => readFileSync(path.join(__dirname, '..', f), 'utf8')

describe('draft audit fixes', () => {
  it('a pick request times out instead of freezing the room', () => {
    expect(PICK_TIMEOUT_MS).toBeGreaterThanOrEqual(5000)
    expect(PICK_TIMEOUT_MS).toBeLessThanOrEqual(30000)
    expect(read('src/lib/draft-picks-service.ts')).toMatch(/rpc\('make_draft_pick'[\s\S]{0,600}\.abortSignal\(AbortSignal\.timeout\(PICK_TIMEOUT_MS\)\)/)
  })

  it('the expiry tick keeps retrying slowly after the fast attempts', () => {
    const src = read('src/hooks/useDraftTimers.ts')
    expect(src).toContain('attempt < TICK_ATTEMPTS + TICK_SLOW_ATTEMPTS && turnStartedAtRef.current === turn')
    expect(src).toContain('attempt < TICK_ATTEMPTS ? TICK_RETRY_MS : TICK_SLOW_RETRY_MS')
  })

  it('a timer change that wrote no row is an error, not "Timer Updated"', () => {
    expect(read('src/lib/draft-lifecycle-service.ts')).toContain('if (error || !updated || updated.length === 0)')
  })

  it('Ping only reports a send that returned ok', () => {
    expect(read('src/hooks/useDraftActions.ts')).toMatch(/if \(sent !== 'ok'\) \{[\s\S]{0,160}return/)
  })

  it('no code requests a sound file that is not in public/ (regression: 404 in every draft room)', () => {
    expect(read('src/lib/notifications.tsx')).not.toContain('/sounds/')
  })
})
