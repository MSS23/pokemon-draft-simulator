'use client'

import { useState } from 'react'
import { Pin } from 'lucide-react'
import { Eyebrow, ShowMoreButton } from '@/components/team-hq/ui'

const SHOWN = 2

/** One Pokemon's pinned damage calcs on its Build card; more than two sit behind "+N more". */
export function PinnedCalcs({ lines }: { lines: string[] }) {
  const [all, setAll] = useState(false)
  if (!lines.length) return null
  return (
    <div data-pinned-calcs className="mt-2 space-y-1 border-t pt-2">
      <Eyebrow><Pin className="mr-1 inline h-3 w-3" aria-hidden />Pinned calcs</Eyebrow>
      <ul className="space-y-0.5 text-xs tabular-nums">
        {(all ? lines : lines.slice(0, SHOWN)).map(line => <li key={line} className="break-words">{line}</li>)}
      </ul>
      {lines.length > SHOWN && <ShowMoreButton expanded={all} hidden={lines.length - SHOWN} onToggle={() => setAll(v => !v)} />}
    </div>
  )
}
