export const REMINDERS = [
  [0, 'No reminder'],
  [15, '15 minutes'],
  [60, '1 hour'],
  [360, '6 hours'],
  [720, '12 hours'],
  [1440, '24 hours'],
  [2880, '48 hours'],
  [4320, '3 days'],
  [10080, '7 days'],
] as const

// Keep response targets separate from league deadlines. The existing notes
// field travels with proposals, counteroffers and competing offers.
const marker = /(?:^|\n|^(\[(?:Counter|Hijack)\] ))\[reply-minutes:(\d{1,5})\]$/

export function stripReminder(notes?: string | null): string {
  return (notes ?? '').replace(marker, '$1')
}

export function withReminder(notes: string, minutes: number): string | undefined {
  const text = stripReminder(notes.trimEnd())
  if (!minutes || !REMINDERS.some(([value]) => minutes === value)) return text || undefined
  return [text, '[reply-minutes:' + minutes + ']'].filter(Boolean).join('\n')
}

export function offerDueAt(offer: { proposed_at: string; notes?: string | null }): number | null {
  const minutes = Number(offer.notes?.match(marker)?.[2])
  const start = Date.parse(offer.proposed_at)
  if (!Number.isFinite(start) || !minutes || !REMINDERS.some(([value]) => minutes === value)) return null
  return start + minutes * 60000
}

export function reminderLabel(due: number, now: number): string {
  if (due <= now) return 'Reply due · offer still open'
  const minutes = Math.ceil((due - now) / 60000)
  const hours = Math.floor(minutes / 60)
  return 'Reply in ' + [hours && hours + 'h', minutes % 60 && minutes % 60 + 'm'].filter(Boolean).join(' ')
}
