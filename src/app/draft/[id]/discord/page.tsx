'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { DiscordSettingsPanel } from '@/components/discord/DiscordSettingsPanel'
import { DraftService } from '@/lib/draft-service'

/** Discord settings for a draft (host) and its league (commissioner). The API decides access. */
export default function DraftDiscordPage() {
  const params = useParams()
  const id = (params.id as string) ?? ''
  const [state, setState] = useState<{ draftId: string; name: string; teams: { id: string; name: string }[] } | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    let cancelled = false
    DraftService.getDraftState(id.toLowerCase())
      .then(s => {
        if (cancelled) return
        if (!s) { setMissing(true); return }
        setState({ draftId: s.draft.id, name: s.draft.name, teams: s.teams.map(t => ({ id: t.id, name: t.name })) })
      })
      .catch(() => { if (!cancelled) setMissing(true) })
    return () => { cancelled = true }
  }, [id])

  if (missing) return <p className="container mx-auto px-3 py-8 text-center text-sm text-muted-foreground">Draft room not found.</p>
  if (!state) return <LoadingScreen title="Loading" />

  return (
    <div className="container mx-auto max-w-3xl space-y-4 px-3 py-4 sm:px-4 sm:py-6">
      <div className="flex items-center gap-2">
        <Button asChild variant="ghost" size="icon" className="h-11 w-11 shrink-0 sm:h-8 sm:w-8" aria-label="Back to the draft">
          <Link href={`/draft/${id}`}><ArrowLeft className="h-4 w-4" /></Link>
        </Button>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Discord</h1>
          <p className="break-words text-sm text-muted-foreground">{state.name}</p>
        </div>
      </div>
      <DiscordSettingsPanel draftId={state.draftId} teams={state.teams} />
    </div>
  )
}
