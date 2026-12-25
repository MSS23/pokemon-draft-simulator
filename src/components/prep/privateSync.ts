type Snapshot<Book> = { book: Book; version: number; dirty: boolean }
type Remote<Book> = { book: Book; version: number }
export type Status = 'checking' | 'saving' | 'saved' | 'error' | 'conflict' | 'guest' | 'memory'

type StorageOptions<Book> = {
  endpoint: string
  restore?: (book: Book) => Book
  migrateAlways?: boolean
  migrate: (entry: unknown) => Book
  guest: (book: Book) => unknown
}

export function createSync<Book>(key: string | null, initial: Book, render: () => void, options: StorageOptions<Book>) {
  const account = key?.match(/^prep:(?:draft:)?[^:]+:(user_[^:]+):/)?.[1]
  let current: Snapshot<Book> = { book: initial, version: 0, dirty: false }
  let status: Status = account ? 'checking' : key ? 'guest' : 'memory'
  let cached = false
  let lastRaw: string | null = null
  try {
    const raw = key && localStorage.getItem(key)
    lastRaw = raw
    if (raw) {
      const entry = JSON.parse(raw)
      // Unversioned browser notes predate sync. Only insert if no account copy exists.
      if (account && entry?.book && Number.isSafeInteger(entry.version)) {
        current = { book: options.restore ? options.restore(entry.book) : entry.book, version: entry.version, dirty: !!entry.dirty }
      } else {
        const book = options.migrate(entry)
        current = { book, version: 0, dirty: !!account && (options.migrateAlways || !equal(book, initial)) }
      }
      cached = true
    }
  } catch { /* Account storage can still work in private browsing. */ }

  let active = false
  let pending = false
  let retryRead = true
  let conflict: Remote<Book> | undefined
  let timer: ReturnType<typeof setTimeout>
  function cache() {
    try {
      if (key) {
        // Late responses from closed editors must not replace a newly edited local draft.
        if (!active && localStorage.getItem(key) !== lastRaw) return
        const raw = JSON.stringify(account ? current : options.guest(current.book))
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
  function accept(remote: Remote<Book>) {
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
        ? fetch(options.endpoint, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body, keepalive: new Blob([body]).size < 60000, signal: AbortSignal.timeout(15000),
          })
        : fetch(options.endpoint + '?key=' + encodeURIComponent(key), {
            cache: 'no-store', signal: AbortSignal.timeout(15000),
          }))
      if (!response.ok && response.status !== 409) throw Error()
      const result: Remote<Book> = await response.json()
      if (!Number.isSafeInteger(result.version)) throw Error()
      retryRead = true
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
      if (active && retryRead && !sent.dirty && !current.dirty && navigator.onLine) {
        retryRead = false
        timer = setTimeout(sync, 1000)
      } else show('error')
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
  function visibilityChanged() {
    if (document.hidden) flush()
    else void sync()
  }
  function mount() {
    active = true
    if (account) {
      void sync()
      window.addEventListener('focus', sync)
      window.addEventListener('online', sync)
      window.addEventListener('pagehide', flush)
      document.addEventListener('visibilitychange', visibilityChanged)
    }
    return () => {
      active = false
      clearTimeout(timer)
      window.removeEventListener('focus', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', visibilityChanged)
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

