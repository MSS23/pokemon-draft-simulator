import Link from 'next/link'
import { Button } from '@/components/ui/button'

interface LeagueLoadErrorProps {
  leagueId: string
  message: string
  retry: () => void
}

export function LeagueLoadError({ leagueId, message, retry }: LeagueLoadErrorProps) {
  return (
    <div className="mx-auto flex min-h-[50vh] max-w-sm flex-col items-center justify-center gap-4 px-4 text-center">
      <p role="alert" className="font-medium">{message}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button className="min-h-11" onClick={retry}>Try again</Button>
        <Button asChild className="min-h-11" variant="outline">
          <Link prefetch={false} href={`/league/${leagueId}`}>Back to league</Link>
        </Button>
      </div>
    </div>
  )
}
