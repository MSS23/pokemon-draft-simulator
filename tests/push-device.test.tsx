import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** This device's push alerts: turned on by a tap only, for one account, and off for everybody else. */

const KEY = Buffer.alloc(65, 4).toString('base64url')
type Sub = { endpoint: string; options: object; toJSON: () => object; unsubscribe: () => Promise<boolean> }
let marker: string | null
let sub: Sub | null
let scope: string | null
let enabled: boolean
let saves: number
let steps: string[]
let saving: Promise<void> | null // holds a POST open
let addresses: number
let queues: Record<string, Promise<unknown>>
const requestPermission = vi.fn()
const api = vi.fn(async (_url: string, init?: { method?: string; body?: string }) => {
  if (!init?.method) return { ok: true, json: async () => ({ enabled }) }
  steps.push(`${init.method} ${JSON.parse(init.body!).endpoint}`)
  if (init.method === 'POST') await saving
  return { ok: init.method === 'DELETE' || saves === 200, status: saves }
})
const close = vi.fn()
const registration = () => ({
  scope: `https://x.test${scope}`, active: {}, installing: null, waiting: null,
  getNotifications: async () => [{ close }],
  pushManager: {
    getSubscription: async () => sub,
    subscribe: async () => {
      const endpoint = `e${++addresses}`
      sub = { endpoint, options: {}, toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { steps.push(`end ${endpoint}`); sub = null; return true } }
      return sub
    },
  },
})
const browser = (change: object = {}) => vi.stubGlobal('navigator', {
  userAgent: 'Chrome', maxTouchPoints: 0,
  locks: { request: (name: string, job: () => unknown) => {
    const turn = (queues[name] ?? Promise.resolve()).then(job)
    queues[name] = turn.catch(() => {})
    return turn
  } },
  serviceWorker: { getRegistration: async () => (scope ? registration() : undefined), register: async (file: string, o: { scope: string }) => { steps.push(`register ${file}`); scope = o.scope; return registration() } },
  ...change,
})

const load = async (key = KEY) => {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', key)
  return { ...await import('@/lib/push-notifications'), ...await import('@/components/draft/NotificationPrompt') }
}

beforeEach(() => {
  marker = null; sub = null; scope = null; enabled = true; saves = 200; steps = []; addresses = 0; saving = null; queues = {}
  api.mockClear(); close.mockClear()
  requestPermission.mockReset().mockImplementation(async () => { (Notification as unknown as { permission: string }).permission = 'granted'; return 'granted' })
  vi.stubGlobal('fetch', api)
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', { permission: 'default', requestPermission })
  vi.stubGlobal('localStorage', {
    getItem: () => marker,
    setItem: (_: string, value: string) => { marker = value },
    removeItem: () => { marker = null },
  })
  browser()
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
const allow = () => { (Notification as unknown as { permission: string }).permission = 'granted' }

describe('the device', () => {
  it('turns on, keeps its address on a refresh, and turns off on the server too', async () => {
    const push = await load()
    allow()
    await push.turnOnPush('ann')
    expect([marker, await push.getPushState('ann'), await push.isPushOn()]).toEqual(['ann', 'on', true])
    await push.turnOnPush('ann', { refresh: true })
    await push.turnOffPush()
    expect(steps).toEqual(['register /push-sw.js', 'POST e1', 'register /push-sw.js', 'POST e1', 'end e1', 'DELETE e1'])
    expect([marker, sub, await push.isPushOn()]).toEqual([null, null, false])
    expect(close).toHaveBeenCalled()
  })

  it('never asks for the permission, and a refresh turns nothing on', async () => {
    const push = await load()
    await expect(push.turnOnPush('ann')).rejects.toThrow()
    allow()
    await push.turnOnPush('ann', { refresh: true })
    expect([requestPermission.mock.calls.length, steps]).toEqual([0, []])
  })

  it('a session change ends the alerts of another account only', async () => {
    const push = await load()
    allow()
    await push.turnOnPush('ann')
    await push.turnOffPush('ann') // a page load by the same account
    expect(marker).toBe('ann')
    await push.turnOffPush('bob')
    expect([marker, sub]).toEqual([null, null])
  })

  it('gives the next account a new address, never the old one', async () => {
    const push = await load()
    allow()
    await push.turnOnPush('ann')
    await push.turnOnPush('bob')
    expect(steps.slice(-3)).toEqual(['register /push-sw.js', 'end e1', 'POST e2'])
    expect(marker).toBe('bob')
  })

  it('leaves nothing behind when the server refuses the device', async () => {
    const push = await load()
    allow()
    saves = 503
    await expect(push.turnOnPush('ann')).rejects.toThrow('503')
    expect([marker, sub]).toEqual([null, null])
  })

  it('tries again on the next page load when the browser cannot unsubscribe', async () => {
    const push = await load()
    allow()
    await push.turnOnPush('ann')
    sub!.unsubscribe = async () => { throw new Error('offline') }
    await expect(push.turnOffPush(null)).rejects.toThrow('offline')
    expect(marker).toBeNull()
    sub!.unsubscribe = async () => { sub = null; return true }
    await push.turnOffPush(null)
    expect(sub).toBeNull()
  })

  it.each([['a refresh', true], ['a first turn-on', false]])('a session change while %s is being saved ends the alerts right after', async (_, refresh) => {
    const push = await load()
    allow()
    if (refresh) await push.turnOnPush('ann')
    let answer = () => {}
    saving = new Promise(r => { answer = r })
    const on = push.turnOnPush('ann', { refresh })
    await waitFor(() => expect(steps.filter(s => s.startsWith('POST'))).toHaveLength(refresh ? 2 : 1))
    const off = push.turnOffPush('bob')
    answer()
    await Promise.all([on, off])
    expect([marker, sub]).toEqual([null, null])
  })

  it('a page load by the same account does not disturb a turn-on in another tab, and clears an abandoned one', async () => {
    const push = await load()
    allow()
    let answer = () => {}
    saving = new Promise(r => { answer = r })
    const on = push.turnOnPush('ann')
    await waitFor(() => expect(steps).toContain('POST e1'))
    const load2 = push.turnOffPush('ann')
    answer()
    await Promise.all([on, load2])
    expect(marker).toBe('ann')
    marker = null // the page was closed half way
    await push.turnOffPush('ann')
    expect([marker, sub]).toEqual([null, null])
  })

  it('knows that another tab turned it off', async () => {
    const push = await load()
    allow()
    await push.turnOnPush('ann')
    await push.getPushState('ann')
    expect(await push.isPushOn()).toBe(true)
    marker = null
    expect(await push.isPushOn()).toBe(false)
    marker = 'ann'; sub = null
    expect(await push.isPushOn()).toBe(false)
  })

  it('leaves an old sw.js with a wider scope alone', async () => {
    const push = await load()
    scope = '/'
    await push.turnOffPush(null)
    expect(close).not.toHaveBeenCalled()
  })
})

describe('the card in the room', () => {
  const show = async (key?: string) => {
    const { NotificationPrompt } = await load(key)
    await act(async () => { render(<NotificationPrompt userId="ann" />) })
  }

  it('asks for the permission from the tap only', async () => {
    await show()
    expect(requestPermission).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(requestPermission).toHaveBeenCalledOnce() // inside the tap, before anything async: Safari needs that
    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn off' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn on' })).toBeEnabled())
    expect(marker).toBeNull()
  })

  it('stops saying that it is on when another tab turned it off', async () => {
    marker = 'ann'; scope = '/push-alerts/'; allow()
    await registration().pushManager.subscribe()
    await show()
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeInTheDocument()
    marker = null
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(await screen.findByRole('button', { name: 'Turn on' })).toBeInTheDocument()
  })

  it('says so when it did not work', async () => {
    saves = 503
    await show()
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(await screen.findByText('That did not work. Try again.')).toBeInTheDocument()
  })

  it.each([['the build has no key', () => '', 0], ['the server cannot send', () => { enabled = false; return KEY }, 1]])(
    'promises nothing while %s', async (_, arrange, calls) => {
      await show(arrange())
      expect(screen.queryByTestId('push-alerts')).toBeNull()
      expect(document.body.textContent).not.toMatch(/closed|locked/)
      expect(api).toHaveBeenCalledTimes(calls)
    })

  it('explains the Home Screen on an iPhone tab, which has no push', async () => {
    browser({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' })
    for (const api of ['Notification', 'PushManager']) Reflect.deleteProperty(window, api)
    await show()
    expect(screen.getByTestId('push-alerts')).toHaveTextContent('Add to Home Screen')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
