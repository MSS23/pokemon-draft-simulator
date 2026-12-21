import { useEffect, useState } from 'react'
import type { Book } from './GameNotebook'

import { createSync } from './privateSync'

export function useGameNotes(key: string | null, load: () => Book) {
  const [, update] = useState(0)
  const [sync] = useState(() => {
    const book = load()
    return createSync<Book>(key, book, () => update(n => n + 1), {
      endpoint: '/api/user/game-notes',
      restore: () => book,
      migrate: () => book,
      guest: value => value,
      migrateAlways: true,
    })
  })
  useEffect(() => sync.mount(), [sync])
  return sync.read()
}

