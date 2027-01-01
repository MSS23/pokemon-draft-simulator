'use client'

import type { ReactNode } from 'react'
import { useNearScreen } from '@/hooks/useNearScreen'

/** Mounts its children, and so their code and reads, once they are about to come on screen. `className` keeps their place. */
export function NearScreen({ className, children }: { className?: string; children: ReactNode }) {
  const [ref, near] = useNearScreen<HTMLDivElement>()
  return <div ref={ref} className={className}>{near && children}</div>
}
