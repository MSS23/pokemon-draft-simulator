import { afterEach, describe, expect, it, vi } from 'vitest'

const hitSharedLimit = vi.fn()
vi.mock('@/lib/rate-limit', () => ({ hitSharedLimit }))
const { isPasswordAttemptBlocked, recordPasswordFailure, PASSWORD_FAILURE_LIMIT } = await import('@/lib/password-attempt-limit')

afterEach(() => hitSharedLimit.mockReset())

describe('draft password attempts', () => {
  it('blocks when the count shared by all instances is used up', async () => {
    hitSharedLimit.mockResolvedValueOnce(0).mockResolvedValueOnce(40)
    expect(await isPasswordAttemptBlocked('user:a')).toBe(false)
    expect(await isPasswordAttemptBlocked('user:a')).toBe(true)
  })
  it('keeps the limit of this instance when the database cannot say', async () => {
    hitSharedLimit.mockResolvedValue(null)
    for (let i = 0; i < PASSWORD_FAILURE_LIMIT; i++) {
      expect(await isPasswordAttemptBlocked('user:b')).toBe(false)
      await recordPasswordFailure('user:b')
    }
    expect(await isPasswordAttemptBlocked('user:b')).toBe(true)
  })
})
