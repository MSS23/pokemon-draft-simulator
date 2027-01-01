import { describe, it, expect } from 'vitest'
import { friendlyError } from '@/lib/friendly-error'

describe('friendlyError', () => {
  it('keeps our own short messages', () => {
    expect(friendlyError(new Error('Only the host can start the draft'), 'x')).toBe('Only the host can start the draft')
    expect(friendlyError(new Error('Insufficient budget! You have 5 points but this costs 10 points.'), 'x')).toContain('Insufficient budget')
  })
  it('hides database and network internals', () => {
    expect(friendlyError(new Error('duplicate key value violates unique constraint "picks_draft_id_pokemon_id_key"'), 'Try again')).toBe('Try again')
    expect(friendlyError(new Error('Failed to fetch'), 'Try again')).toBe('Try again')
    expect(friendlyError(new Error('JWT expired'), 'Try again')).toBe('Try again')
    expect(friendlyError(new Error('Loading chunk 812 failed.\n(error: https://draftpokemon.com/_next/static/chunks/812.js)'), 'Try again')).toBe('Try again')
  })
  it('falls back for non-errors and empty messages', () => {
    expect(friendlyError('boom', 'Try again')).toBe('Try again')
    expect(friendlyError(new Error(''), 'Try again')).toBe('Try again')
  })
})
