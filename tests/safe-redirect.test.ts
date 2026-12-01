import { describe, it, expect } from 'vitest'
import { sanitizeRedirect } from '@/lib/safe-redirect'

const FB = '/dashboard'

describe('sanitizeRedirect', () => {
  it('keeps same-origin relative paths with query strings', () => {
    expect(sanitizeRedirect('/join-draft?code=ABC123', FB)).toBe('/join-draft?code=ABC123')
    expect(sanitizeRedirect('/draft/abc123', FB)).toBe('/draft/abc123')
    expect(sanitizeRedirect('/', FB)).toBe('/')
  })

  it('takes the first value of an array', () => {
    expect(sanitizeRedirect(['/a', '/b'], FB)).toBe('/a')
  })

  it.each([
    [undefined],
    [null],
    [''],
    ['dashboard'],
    ['https://evil.com'],
    ['http://evil.com/path'],
    ['javascript:alert(1)'],
    ['data:text/html,hi'],
    ['//evil.com'],
    ['///evil.com'],
    ['/\\evil.com'],
    ['\\\\evil.com'],
    ['/%2Fevil.com'],
    ['%2F%2Fevil.com'],
    ['/%5Cevil.com'],
    ['/%252F%252Fevil.com'],
    ['/\tevil'],
    ['/%0d%0aSet-Cookie:x'],
    ['/%E0%A4%A'],
    [' /dashboard'],
  ])('rejects %j', (raw) => {
    expect(sanitizeRedirect(raw as string | null | undefined, FB)).toBe(FB)
  })
})
