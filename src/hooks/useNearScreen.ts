import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

/** True from the moment the element comes within 600 px of the screen: a card far down the page waits with its reads. Printing counts as near. */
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
    // In the page before the browser takes its copy; what a card then still has to read is not waited for.
    const beforePrint = () => flushSync(() => setNear(true))
    window.addEventListener('beforeprint', beforePrint)
    return () => { observer.disconnect(); window.removeEventListener('beforeprint', beforePrint) }
  }, [])
  return [ref, near] as const
}
