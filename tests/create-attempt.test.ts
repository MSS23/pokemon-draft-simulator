import { beforeEach, expect, it, vi } from 'vitest'

const body = { name: 'Cup', hostName: 'Ash' }
/** A fresh module is a reloaded page: memory is gone, sessionStorage stays. */
const page = async () => { vi.resetModules(); return import('@/lib/create-attempt') }
beforeEach(() => sessionStorage.clear())

it('keeps the token for a retry and a reload, and renews it after a change or a success', async () => {
  let { attemptToken, attemptDone } = await page()
  const first = attemptToken('ash', 'cup', body)
  expect(attemptToken('ash', 'cup', { ...body })).toBe(first);
  ({ attemptToken, attemptDone } = await page())
  expect(attemptToken('ash', 'cup', body)).toBe(first)
  expect(attemptToken('brock', 'cup', body)).not.toBe(first)
  const changed = attemptToken('ash', 'cup', { ...body, name: 'Other' })
  expect(changed).not.toBe(first)
  attemptDone('ash', 'cup', first) // a late success of the older attempt
  expect(attemptToken('ash', 'cup', { ...body, name: 'Other' })).toBe(changed)
  attemptDone('ash', 'cup', changed)
  expect(attemptToken('ash', 'cup', { ...body, name: 'Other' })).not.toBe(changed)
})

it('never stores a password, and starts anew when it cannot tell whether the password changed', async () => {
  const withPassword = { ...body, password: 'hunter2' }
  let { attemptToken } = await page()
  const first = attemptToken('ash', 'cup', withPassword)
  expect(attemptToken('ash', 'cup', withPassword)).toBe(first)
  expect(sessionStorage.getItem('create-attempt:ash:cup')).not.toContain('hunter2');
  ({ attemptToken } = await page())
  expect(attemptToken('ash', 'cup', withPassword)).not.toBe(first)
})
