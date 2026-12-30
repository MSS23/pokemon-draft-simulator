import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { initialFormatId } from '@/app/create-draft/format-param'
import { DEFAULT_FORMAT, OFFERED_FORMATS } from '@/lib/formats'

describe('create-draft ?format= param', () => {
  it('accepts every offered format id', () => {
    for (const f of OFFERED_FORMATS) expect(initialFormatId(f.id)).toBe(f.id)
  })

  it('ignores missing, unknown, hidden and custom ids', () => {
    expect(initialFormatId('gen9-ou')).toBe(DEFAULT_FORMAT)
    expect(initialFormatId(null)).toBe(DEFAULT_FORMAT)
    expect(initialFormatId('')).toBe(DEFAULT_FORMAT)
    expect(initialFormatId('nope')).toBe(DEFAULT_FORMAT)
    expect(initialFormatId('custom')).toBe(DEFAULT_FORMAT)
  })

  it('page seeds the form from the param inside a Suspense boundary', () => {
    const src = readFileSync(join(process.cwd(), 'src/app/create-draft/page.tsx'), 'utf8')
    expect(src).toContain('formatId: initialFormatId(searchParams.get("format"))')
    expect(src).toMatch(/<Suspense[\s\S]*<CreateDraftForm \/>[\s\S]*<\/Suspense>/)
  })
})
