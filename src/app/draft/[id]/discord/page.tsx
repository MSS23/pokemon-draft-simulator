'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { DiscordSettingsPanel } from '@/components/discord/DiscordSettingsPanel'
import { useAuth } from '@/contexts/AuthContext'
import { DraftService } from '@/lib/draft-service'

/** Discord settings for a draft (host) and its league (commissioner). The API decides access. */
export default function DraftDiscordPage() {
  const params = useParams()
  const id = (params.id as string) ?? ''
  const { user } = useAuth()
  // One page per account and room: another viewer never sees what this one loaded or typed.
  return <DraftDiscord key={`${user?.id}:${id}`} id={id} />
}

function DraftDiscord({ id }: { id: string }) {
  const [state, setState] = useState<{ draftId: string; name: string; teams: { id: string; name: string }[] } | null>(null)
  const [problem, setProblem] = useState<'missing' | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    // Its short cache may hold what another account was allowed to read.
    DraftService.invalidateDraftStateCache(id)
    DraftService.getDraftState(id.toLowerCase())
      .then(s => {
        if (cancelled) return
        setProblem(s ? null : 'missing')
        setState(s && { draftId: s.draft.id, name: s.draft.name, teams: s.teams.map(t => ({ id: t.id, name: t.name })) })
      })
      .catch(() => { if (!cancelled) setProblem('failed') })
    return () => { cancelled = true }
  }, [id, attempt])

  if (problem === 'failed' && !state) {
    return (
      <div role="alert" className="page-reading space-y-3 text-center">
        <p className="text-sm text-muted-foreground">Could not load the draft. Check your connection and try again.</p>
        <Button className="min-h-11" onClick={() => { setProblem(null); setAttempt(n => n + 1) }}>Try again</Button>
      </div>
    )
  }
  if (problem === 'missing') return <p className="page-reading text-center text-sm text-muted-foreground">Draft room not found.</p>
  if (!state) return <LoadingScreen title="Loading" />

  return (
    <div className="page-reading space-y-4">
      <div className="flex items-center gap-2">
        <Button asChild variant="ghost" size="icon" className="h-11 w-11 shrink-0 sm:h-8 sm:w-8" aria-label="Back to the draft">
          <Link href={`/draft/${id}`}><ArrowLeft className="h-4 w-4" /></Link>
        </Button>
        <div className="min-w-0">
          <h1 className="page-title">Discord</h1>
          <p className="break-words text-sm text-muted-foreground">{state.name}</p>
        </div>
      </div>
      <DiscordSettingsPanel draftId={state.draftId} teams={state.teams} />
    </div>
  )
}
