import { useEffect, useState } from 'react'
import type { Book } from './GameNotebook'

type Snapshot = { book: Book; version: number; dirty: boolean }
type Remote = { book: Book; version: number }
type Status = 'checking' | 'saving' | 'saved' | 'error' | 'conflict' | 'guest' | 'memory'

function accountKey(key: string | null) {
  return key?.match(/^prep:(?:draft:)?[^:]+:(user_[^:]+):games:/)?.[1]
}

function createSync(key: string | null, initial: Book, render: () => void) {
  const account = accountKey(key)
  let current: Snapshot = { book: initial, version: 0, dirty: false }
  let status: Status = account ? 'checking' : key ? 'guest' : 'memory'
  let cached = false
  let lastRaw: string | null = null
  try {
    const raw = key && localStorage.getItem(key)
    lastRaw = raw
    if (raw && account) {
      const entry = JSON.parse(raw)
      // Unversioned browser notes predate sync. Only insert if no account copy exists.
      current = entry.book ? { ...entry, book: initial } : { book: initial, version: 0, dirty: true }
      cached = true
    }
  } catch { /* Account storage can still work in private browsing. */ }

  let active = false
  let pending = false
  let conflict: Remote | undefined
  let timer: ReturnType<typeof setTimeout>
  function cache() {
    try {
      if (key) {
        // Late responses from closed editors must not replace a newly edited local draft.
        if (!active && localStorage.getItem(key) !== lastRaw) return
        const raw = JSON.stringify(account ? current : current.book)
        localStorage.setItem(key, raw)
        lastRaw = raw
      }
      cached = !!key
    } catch { cached = false }
  }
  function show(next: Status) {
    status = next
    if (active) render()
  }
  function accept(remote: Remote) {
    conflict = undefined
    current = { book: remote.book, version: remote.version, dirty: false }
    cache()
    show('saved')
  }
  async function sync() {
    if (!account || !key || pending || conflict) return
    clearTimeout(timer)
    const sent = current
    pending = true
    try {
      const body = JSON.stringify({ key, version: sent.version, book: sent.book })
      const response = await (sent.dirty
        ? fetch('/api/user/game-notes', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body, keepalive: new Blob([body]).size < 60000, signal: AbortSignal.timeout(15000),
          })
        : fetch('/api/user/game-notes?key=' + encodeURIComponent(key), {
            cache: 'no-store', signal: AbortSignal.timeout(15000),
          }))
      if (!response.ok && response.status !== 409) throw Error()
      const result: Remote = await response.json()
      if (!Number.isSafeInteger(result.version)) throw Error()
      if (response.status === 409) {
        if (!result.book) throw Error()
        // An interrupted response may leave an already committed draft marked dirty.
        if (equal(current.book, result.book)) accept(result)
        else {
          conflict = result
          show('conflict')
        }
        return
      }
      if (sent === current) {
        if (result.book && result.version >= current.version) accept(result)
        else if (!result.book && current.version) throw Error()
        else show('saved')
        return
      }
      // An edit arrived during the request. Only advance past our own successful write.
      if (sent.dirty) {
        current = { ...current, version: result.version }
        cache()
      }
      clearTimeout(timer)
      timer = setTimeout(sync, active ? 300 : 0)
    } catch {
      show('error')
    } finally {
      pending = false
    }
  }
  function save(book: Book) {
    current = { book, version: current.version, dirty: true }
    cache()
    if (!account) return show(cached ? 'guest' : 'memory')
    if (conflict) return show('conflict')
    show('saving')
    clearTimeout(timer)
    timer = setTimeout(sync, 350)
  }
  function flush() {
    if (current.dirty) void sync()
  }
  function mount() {
    active = true
    if (account) {
      void sync()
      window.addEventListener('focus', sync)
      window.addEventListener('online', sync)
      window.addEventListener('pagehide', flush)
      document.addEventListener('visibilitychange', sync)
    }
    return () => {
      active = false
      clearTimeout(timer)
      window.removeEventListener('focus', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', sync)
      flush()
    }
  }
  function resolve(useDevice: boolean) {
    if (!conflict) return
    if (!useDevice) return accept(conflict)
    current = { ...current, version: conflict.version }
    conflict = undefined
    show('saving')
    void sync()
  }
  return { mount, read: () => ({ book: current.book, cached, status, save, resolve, retry: sync }) }
}

// JSONB may reorder object keys on the server.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k,v]) => Object.hasOwn(b, k) && equal(v, Reflect.get(b, k)))
}

export function useGameNotes(key: string | null, load: () => Book) {
  const [, update] = useState(0)
  const [sync] = useState(() => createSync(key, load(), () => update(n => n + 1)))
  useEffect(() => sync.mount(), [sync])
  return sync.read()
}

