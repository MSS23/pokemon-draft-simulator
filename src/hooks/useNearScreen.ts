import { useEffect, useRef, useState } from 'react'

/** True from the moment the element comes within 600 px of the screen: a card far down the page waits with its reads. */
export function useNearScreen<T extends Element>() {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') { setNear(true); return }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      setNear(true)
      observer.disconnect()
    }, { rootMargin: '600px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, near] as const
}
