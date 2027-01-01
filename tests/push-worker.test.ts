// @vitest-environment node
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { beforeEach, expect, it, vi } from 'vitest'

const source = readFileSync('public/push-sw.js', 'utf8')
let listeners: Record<string, (event: object) => void>
let pages: { url: string; focused: boolean; focus: () => void }[]
let shown: { title: string; silent: boolean; data: { url: string }; body: string }[]
let opened: string[]

beforeEach(() => {
  listeners = {}; pages = []; shown = []; opened = []
  const self = {
    location: { origin: 'https://x.test' },
    addEventListener: (type: string, fn: (e: object) => void) => { listeners[type] = fn },
    clients: { matchAll: async () => pages, openWindow: async (url: string) => { opened.push(url) } },
    registration: {
      showNotification: async (title: string, options: object) => {
        shown.push({ title, ...options } as (typeof shown)[number])
      },
    },
  }
  runInNewContext(source, { self, URL })
})
const fire = async (type: string, event: object) => {
  let work: Promise<unknown> = Promise.resolve()
  listeners[type]({ ...event, waitUntil: (p: Promise<unknown>) => { work = p } })
  await work
}
const alert = { title: 'Your turn came up', body: 'Open the draft room to see if it is still your pick.', url: '/draft/abc', tag: 't' }
const push = (data: unknown = alert) => fire('push', { data: { json: () => { if (data === 'junk') throw new Error(); return data } } })
const tap = (data: object) => fire('notificationclick', { notification: { data, close: vi.fn() } })

it('caches nothing and answers no page request', () => {
  expect(Object.keys(listeners).sort()).toEqual(['install', 'notificationclick', 'push'])
})

it('shows the alert with sound, and silently when the room is in front', async () => {
  await push()
  pages = [{ url: 'https://x.test/draft/ABC?x=1', focused: true, focus: vi.fn() }]
  await push()
  expect(shown.map(s => [s.title, s.silent])).toEqual([['Your turn came up', false], ['Your turn came up', true]])
})

it('always shows something, a broken message included', async () => {
  await push('junk')
  expect(shown).toMatchObject([{ title: 'DraftPokemon', data: { url: '/' } }])
})

it('a tap opens the room, or the page that has it', async () => {
  const data = { url: '/draft/abc' }
  await tap(data)
  const focus = vi.fn()
  pages = [{ url: 'https://x.test/draft/ABC', focused: false, focus }]
  await tap(data)
  expect(focus).toHaveBeenCalledOnce()
  expect(opened).toEqual(['/draft/abc'])
})
