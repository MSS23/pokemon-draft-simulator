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
    <section aria-label="Snake draft preview" className="rounded-xl border bg-card text-card-foreground p-4 sm:p-6">
      <h2 className="text-xl font-bold tracking-tight">Try a snake draft</h2>
      <p className="mt-1 text-sm text-muted-foreground">Choose a slot · {PRACTICE_TEAMS - 1} bots · No sign-in</p>
      <div className="mt-4 flex gap-1.5 sm:gap-2">
        <div aria-hidden="true" className="hidden flex-col justify-around text-muted-foreground sm:flex">
          <ArrowRight size={15} /><ArrowLeft size={15} /><ArrowRight size={15} />
        </div>
        <div className="grid grid-cols-8 flex-1 gap-1 sm:gap-1.5">
          {slots.map((slot, index) => (
            <button type="button" key={slot} aria-label={`Draft slot ${slot}: picks ${picks[index].join(' ')}`} aria-pressed={slot === selected}
              onClick={() => setSelected(slot)}
              className="group rounded-lg space-y-1 sm:space-y-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              {picks[index].map(turn => (
                <span key={turn} className={cn('flex items-center justify-center rounded-md h-8 sm:h-12 text-sm font-semibold tabular-nums',
                  selected === slot ? 'bg-primary text-primary-foreground ring-1 ring-foreground/30' : 'bg-muted group-hover:bg-primary/15'
                )}>{turn}{' '}</span>
              ))}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between sm:hidden">
        <button type="button" aria-label="Previous slot" disabled={selected === 1} onClick={() => setSelected(selected - 1)}
          className="grid size-11 place-items-center rounded-lg hover:bg-muted disabled:opacity-40">
          <ArrowLeft size={18} />
        </button>
        <span className="text-sm text-muted-foreground">Slot {selected} of {slots.length}</span>
        <button type="button" aria-label="Next slot" disabled={selected === slots.length} onClick={() => setSelected(selected + 1)}
          className="grid size-11 place-items-center rounded-lg hover:bg-muted disabled:opacity-40">
          <ArrowRight size={18} />
        </button>
      </div>
      <div className="my-1 flex flex-wrap items-center justify-between gap-x-2">
        <p className="text-sm tabular-nums" aria-live="polite" aria-atomic="true">
          Your picks <strong>#{turns[0]}, #{turns[1]} and #{turns[2]}</strong>
        </p>
        <Link className="flex min-h-11 items-center text-sm font-semibold text-primary hover:underline" href={`/mock-draft?slot=${selected}`}>Customize</Link>
      </div>
      <Button asChild variant="outline" className="w-full h-11">
        <Link href={`/mock-draft?slot=${selected}&start=1`}>Practice from slot {selected}</Link>
      </Button>
    </section>
  )
}
