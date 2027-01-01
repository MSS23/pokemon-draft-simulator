import Link from 'next/link'
import { Button } from '@/components/ui/button'

/** A league without any match yet: the commissioner gets the import, everyone else learns who they are waiting for. */
export function NoSchedule({ leagueId, canImport }: { leagueId: string; canImport: boolean }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
      <p>{canImport ? 'This league has no matches yet. Import your schedule to open week 1.' : 'This league has no matches yet. The commissioner still has to add the schedule.'}</p>
      {canImport && <Button asChild><Link href={`/league/${leagueId}/admin?tab=settings`}>Import schedule</Link></Button>}
    </div>
  )
}
