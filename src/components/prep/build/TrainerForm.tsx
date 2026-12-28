'use client'

import { Button } from '@/components/ui/button'
import { EMPTY_TRAINER, readTrainer, TRAINER_FIELDS, type TrainerInfo } from '@/lib/prep/trainer-info'

export interface TrainerState { info: TrainerInfo; setInfo: (next: TrainerInfo) => void }

/** The details every printable team sheet reuses. Saved as you type, per account. */
export function TrainerForm({ info, setInfo }: TrainerState) {
  const filled = TRAINER_FIELDS.some(f => info[f.key])
  return (
    <fieldset data-trainer-form className="space-y-2 border-t pt-3">
      <legend className="sr-only">Trainer info</legend>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Trainer info</p>
          <p className="text-xs text-muted-foreground">Fill in once. Every printable team sheet uses it. Private to you.</p>
        </div>
        {filled && <Button type="button" size="sm" variant="outline" className="h-11 md:h-8" onClick={() => setInfo(EMPTY_TRAINER)}>Clear trainer info</Button>}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
        {TRAINER_FIELDS.map(f => (
          <label key={f.key} htmlFor={`trainer-${f.key}`} className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted-foreground">{f.label}
            <input id={`trainer-${f.key}`} name={`trainer-${f.key}`} value={info[f.key]} maxLength={f.max} autoComplete={f.autoComplete} spellCheck={false}
              onChange={e => setInfo(readTrainer({ ...info, [f.key]: e.target.value }))}
              className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm font-normal text-foreground focus:outline-none focus:ring-2 focus:ring-ring md:h-9" />
          </label>
        ))}
      </div>
    </fieldset>
  )
}
