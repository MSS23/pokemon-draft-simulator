'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { snakeOrderForTurn } from '@/utils/draft'
import { PRACTICE_TEAMS } from '@/lib/mock-draft/slot'

const slots = Array.from({ length: PRACTICE_TEAMS }, (_, i) => i + 1)
const rounds = [0, 1, 2]
const picks = slots.map(slot => rounds.map(round =>
  round * PRACTICE_TEAMS + snakeOrderForTurn(round * PRACTICE_TEAMS + slot, PRACTICE_TEAMS)!
))

/** Each column is one player's seat. Round two runs right to left. */
export function SlotPreview() {
  const [selected, setSelected] = useState(1)
  const turns = picks[selected - 1]
  return (
    <section aria-label="Snake draft preview" className="rounded-2xl border bg-card text-card-foreground p-4 sm:p-6 shadow-lg">
      <h2 className="text-lg font-bold tracking-tight">Try a snake draft</h2>
      <p className="mt-1 text-sm text-muted-foreground">Choose a slot to see your first three picks.</p>
      <div className="mt-5 flex gap-1.5 sm:gap-2">
        <div aria-hidden="true" className="flex flex-col justify-around text-muted-foreground">
          <ArrowRight size={15} /><ArrowLeft size={15} /><ArrowRight size={15} />
        </div>
        <div className="grid grid-cols-8 flex-1 gap-1 sm:gap-1.5">
          {slots.map((slot, index) => (
            <button type="button" key={slot} aria-label={`Draft slot ${slot}`} aria-pressed={slot === selected}
              onClick={() => setSelected(slot)}
              className="group rounded-lg space-y-1 sm:space-y-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              {picks[index].map(turn => (
                <span key={turn} className={cn('flex items-center justify-center rounded-md h-9 sm:h-10 text-xs sm:text-sm font-semibold tabular-nums',
                  selected === slot ? 'bg-primary text-primary-foreground ring-1 ring-foreground/30' : 'bg-muted group-hover:bg-primary/15'
                )}>{turn}</span>
              ))}
            </button>
          ))}
        </div>
      </div>
      <p className="my-4 text-sm text-center tabular-nums" aria-live="polite" aria-atomic="true">
        Your picks <strong>#{turns[0]}, #{turns[1]} and #{turns[2]}</strong>
      </p>
      <Button asChild className="w-full h-11">
        <Link href={`/mock-draft?slot=${selected}`}>Practice from slot {selected}</Link>
      </Button>
      <p className="text-center text-xs text-muted-foreground mt-3">Play against {PRACTICE_TEAMS - 1} bots without signing in.</p>
    </section>
  )
}
