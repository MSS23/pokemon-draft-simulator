import { useEffect, useState } from 'react'

/** True once `waiting` has lasted `ms`. For waits on Clerk, whose script can be blocked and then never answers. */
export function useLate(waiting: boolean, ms = 10_000): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setLate(true), ms)
    return () => { clearTimeout(timer); setLate(false) }
  }, [waiting, ms])
  return waiting && late
}
