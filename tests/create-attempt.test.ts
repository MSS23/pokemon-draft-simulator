import { beforeEach, expect, it, vi } from 'vitest'

/** A fresh module is a reloaded page: memory is gone, sessionStorage stays. */
const page = async () => { vi.resetModules(); return import('@/lib/create-attempt') }
beforeEach(() => sessionStorage.clear())

it('keeps the token for a retry and a reload, per account and form, and renews it after a success only', async () => {
  let { attemptToken, attemptDone } = await page()
  const first = attemptToken('ash', 'cup')
  expect(attemptToken('ash', 'cup')).toBe(first);
  ({ attemptToken, attemptDone } = await page())
  expect(attemptToken('ash', 'cup')).toBe(first)
  expect(attemptToken('brock', 'cup')).not.toBe(first)
  expect(attemptToken('ash', 'league')).not.toBe(first)
  attemptDone('ash', 'cup', 'another') // a late success of an older attempt
  expect(attemptToken('ash', 'cup')).toBe(first)
  attemptDone('ash', 'cup', first)
  expect(attemptToken('ash', 'cup')).not.toBe(first)
})

it('stores the random token and nothing of the setup', async () => {
  const token = (await page()).attemptToken('ash', 'cup')
  expect(JSON.parse(sessionStorage.getItem('create-attempt:ash:cup')!)).toEqual({ token })
})
