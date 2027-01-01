'use client'

import { useEffect, useState } from 'react'
import { TOUR_OPEN_EVENT } from './tour-event'

type Guide = typeof import('./TourGuide').GlobalTourGuide

/** Listens for the tour on every page; the tour itself loads the first time it is opened. */
export function TourProvider() {
  const [Guide, setGuide] = useState<Guide | null>(null)
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    const open = () => {
      import('./TourGuide').then(({ GlobalTourGuide }) => {
        setGuide(() => GlobalTourGuide)
        setIsOpen(true)
      }).catch(() => {}) // offline: the next click tries again
    }
    // Auto-open on first login
    if (localStorage.getItem('tour:pendingStart')) {
      localStorage.removeItem('tour:pendingStart')
      if (!localStorage.getItem('tour:completed')) {
        localStorage.removeItem('tour:favoritePokemon') // force picker on first run
        open()
      }
    }
    window.addEventListener(TOUR_OPEN_EVENT, open)
    return () => window.removeEventListener(TOUR_OPEN_EVENT, open)
  }, [])

  return Guide && <Guide isOpen={isOpen} onClose={() => setIsOpen(false)} />
}
