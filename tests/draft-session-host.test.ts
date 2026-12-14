import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

describe('host controls and ?isHost=true (regression: a shared host URL showed host controls to anyone)', () => {
  it('the URL flag is only used until participants load; then is_host decides', () => {
    const src = readFileSync(path.join(__dirname, '..', 'src', 'hooks', 'useDraftSession.ts'), 'utf8')
    expect(src).not.toContain("isHostParam || viewerRole === 'host'")
    expect(src).toContain("=== 0 ? isHostParam : viewerRole === 'host'")
  })
})
