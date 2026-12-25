import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

// Native disclosure keeps a player's calculator inputs intact while comparing sections.
export function MatchupDetails({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group/analysis min-w-0 rounded-xl border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm font-semibold hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground group-open/analysis:rotate-180" />
      </summary>
      <div className="min-w-0 [&>*:last-child]:mb-0">{children}</div>
    </details>
  )
}
