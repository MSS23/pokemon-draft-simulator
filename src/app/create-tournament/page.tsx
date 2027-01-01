'use client'

import { useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { useAuth } from '@/contexts/AuthContext'
import { DEFAULT_FORMAT, OFFERED_FORMATS, getFormatById } from '@/lib/formats'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'
import { attemptDone, attemptToken } from '@/lib/create-attempt'
import { validateName } from '@/lib/profanity'
import { createLogger } from '@/lib/logger'
import {
  Swords, Trophy, ArrowLeft, Loader2, Shield, ChevronLeft, ChevronRight, GitBranch,
} from 'lucide-react'

const log = createLogger('CreateTournamentPage')

const VGC_FORMATS = OFFERED_FORMATS
  .filter(f => f.category === 'vgc')
  .sort((a, b) => b.meta.popularity - a.meta.popularity || b.meta.lastUpdated.localeCompare(a.meta.lastUpdated))

const STEPS = [
  { id: 'format', label: 'Format' },
  { id: 'settings', label: 'Settings' },
] as const

export default function CreateTournamentPage() {
  const router = useRouter()
  const { user, loading: authLoading } = useAuth()
  const [step, setStep] = useState(0)
  const [isCreating, setIsCreating] = useState(false)

  const [name, setName] = useState('')
  const [formatId, setFormatId] = useState('')
  const [tournamentType, setTournamentType] = useState<'single-elimination' | 'double-elimination'>('single-elimination')
  const [matchFormat, setMatchFormat] = useState<'best_of_1' | 'best_of_3'>('best_of_3')

  const selectedFormat = formatId ? getFormatById(formatId) : null

  const changeStep = (next: number) => {
    setStep(next)
    window.scrollTo({ top: 0 })
  }

  const canProceed = (s: number) => {
    if (s === 0) return !!formatId
    if (s === 1) return name.trim().length > 0
    return true
  }

  const handleCreate = useCallback(async () => {
    if (!user) return
    setIsCreating(true)
    try {
      const nameCheck = validateName(name, { fieldLabel: 'Tournament name', maxLength: 60 });
      if (!nameCheck.ok) { notify.warning('Invalid tournament name', nameCheck.reason!); setIsCreating(false); return; }
      const displayName = user.user_metadata?.display_name || user.email?.split('@')[0] || 'Host'
      // Server-side route: bypasses RLS via service role key + Clerk auth(),
      // matching the /api/draft/create flow.
      const request = { name: name.trim(), formatId, tournamentType, matchFormat, hostName: displayName }
      const attempt = attemptToken(user.id, 'create-tournament', request)
      const res = await fetch('/api/tournament/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...request, attempt }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        if (data.pending) { notify.info('Almost there', data.error); setIsCreating(false); return }
        throw new Error(data.error || `Tournament creation failed (HTTP ${res.status})`)
      }
      const { leagueId, roomCode } = (await res.json()) as { leagueId: string; roomCode: string }
      attemptDone(user.id, 'create-tournament', attempt)
      notify.success('Tournament Created!', `Room code: ${roomCode}`)
      router.push(`/tournament/${leagueId}`)
    } catch (err) {
      log.error('Failed to create tournament:', err)
      notify.error('Failed', friendlyError(err, 'Could not create tournament'))
      setIsCreating(false) // not after a success: a second tap while the page opens would make another tournament
    }
  }, [user, name, formatId, tournamentType, matchFormat, router])

  if (authLoading) {
    return (
      <SidebarLayout>
        <LoadingScreen title="Loading..." waitingForSignIn={authLoading} />
      </SidebarLayout>
    )
  }

  if (!user) {
    return (
      <SidebarLayout>
        <div className="min-h-[65dvh] flex items-center justify-center p-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-[var(--card-pad)] space-y-3">
              <h1 className="flex items-center gap-2 font-semibold text-lg">
                <Shield className="h-6 w-6 text-yellow-500" />Sign In Required
              </h1>
              <p className="text-sm text-muted-foreground">Sign in to create and manage tournaments.</p>
              <div className="flex gap-3">
                <Button variant="outline" onClick={() => router.push('/')} className="flex-1 min-h-11">Go Back</Button>
                <Button onClick={() => router.push('/sign-in?redirect_url=%2Fcreate-tournament')} className="flex-1 min-h-11">Sign In</Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </SidebarLayout>
    )
  }

  return (
    <SidebarLayout>
      <div className="page-narrow">
        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label="Back to dashboard" onClick={() => router.push('/dashboard')}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="page-title">Create Tournament</h1>
            <p className="text-sm text-muted-foreground">Pick a format, share the room code, and start when ready</p>
          </div>
        </div>

        {/* Step indicator */}
        <div className="flex items-center gap-2 mb-6">
          {STEPS.map((s, i) => (
            <div key={s.id} aria-current={i === step ? "step" : undefined} className="flex items-center gap-2">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                i === step ? 'bg-primary text-primary-foreground' :
                i < step ? 'bg-green-600 text-white' :
                'bg-muted text-muted-foreground'
              }`}>{i + 1}</div>
              <span className={`text-sm ${i === step ? 'font-medium' : 'text-muted-foreground'}`}>{s.label}</span>
              {i < STEPS.length - 1 && <div className="w-8 h-px bg-border" />}
            </div>
          ))}
        </div>

        <Card>
          <CardContent className="p-[var(--card-pad)] space-y-6">
            {/* Step 0: Format */}
            {step === 0 && (
              <div className="space-y-4">
                <Label className="text-base font-semibold mb-3 block">Choose a Regulation</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {VGC_FORMATS.map(fmt => (
                    <button
                      key={fmt.id}
                      aria-pressed={formatId === fmt.id}
                      onClick={() => {
                        setFormatId(fmt.id)
                        if (!name.trim() || name === `${selectedFormat?.shortName} Tournament`) setName(`${fmt.shortName} Tournament`)
                      }}
                      className={`p-3 border-2 rounded-lg text-left transition-colors ${
                        formatId === fmt.id
                          ? 'border-primary bg-primary/5'
                          : 'border-border hover:border-muted-foreground/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
                        <span className="font-semibold text-sm">{fmt.shortName}</span>
                        <Badge variant="outline" size="sm" className="text-[10px] whitespace-nowrap">Gen {fmt.generation}</Badge>
                        {fmt.id === DEFAULT_FORMAT && <Badge variant="secondary" size="sm" className="text-[10px] whitespace-nowrap">Current format</Badge>}
                        {fmt.gameType === 'doubles' && <Badge variant="secondary" size="sm" className="text-[10px]">Doubles</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground line-clamp-2">{fmt.description}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Step 1: Settings */}
            {step === 1 && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="tournament-name">Tournament Name</Label>
                  <Input
                    id="tournament-name"
                    className="min-h-11"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="My Tournament"
                  />
                </div>

                {/* Elimination Type */}
                <div className="space-y-2">
                  <Label>Elimination Type</Label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      onClick={() => setTournamentType('single-elimination')}
                      className={`p-3 border-2 rounded-lg text-left transition-colors ${
                        tournamentType === 'single-elimination'
                          ? 'border-primary bg-primary/5'
                          : 'border-border hover:border-muted-foreground/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <GitBranch className="h-4 w-4" />
                        <span className="font-semibold text-sm">Single Elimination</span>
                      </div>
                      <p className="text-xs text-muted-foreground">Lose once and you&apos;re out</p>
                    </button>
                    <button
                      type="button"
                      disabled
                      aria-describedby="double-elimination-status"
                      className="p-3 border-2 rounded-lg text-left border-border opacity-60 cursor-not-allowed"
                    >
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <GitBranch className="h-4 w-4 rotate-180" />
                        <span className="font-semibold text-sm">Double Elimination</span>
                        <Badge variant="outline" size="sm" className="text-[10px]">Coming soon</Badge>
                      </div>
                      <p id="double-elimination-status" className="text-xs text-muted-foreground">
                        Double elimination is unavailable for now.
                      </p>
                    </button>
                  </div>
                </div>

                {/* Match Format */}
                <div className="space-y-2">
                  <Label htmlFor="match-format">Match Format</Label>
                  <Select value={matchFormat} onValueChange={v => setMatchFormat(v as 'best_of_1' | 'best_of_3')}>
                    <SelectTrigger id="match-format" className="min-h-11"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="best_of_1">Best of 1</SelectItem>
                      <SelectItem value="best_of_3">Best of 3 (recommended)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Summary */}
                <div className="p-4 bg-muted/50 rounded-lg space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Trophy className="h-4 w-4 text-yellow-500" />
                    Summary
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                    <span className="text-muted-foreground">Name</span>
                    <span className="font-medium [overflow-wrap:anywhere]">{name || '—'}</span>
                    <span className="text-muted-foreground">Format</span>
                    <span className="font-medium">{selectedFormat?.shortName || '—'}</span>
                    <span className="text-muted-foreground">Bracket</span>
                    <span className="font-medium capitalize">{tournamentType.replace('-', ' ')}</span>
                    <span className="text-muted-foreground">Match Format</span>
                    <span className="font-medium">{matchFormat === 'best_of_3' ? 'Best of 3' : 'Best of 1'}</span>
                  </div>
                  <p className="text-xs text-muted-foreground pt-2 border-t">
                    After creating, share the room code with players. Start when everyone has joined (2–32 players).
                  </p>
                </div>
              </div>
            )}

            {/* Navigation */}
            <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2 pt-2 [&>button]:min-h-11">
              <Button
                variant="outline"
                onClick={() => step === 0 ? router.push('/dashboard') : changeStep(0)}
              >
                <ChevronLeft className="h-4 w-4 mr-1" />{step === 0 ? 'Cancel' : 'Back'}
              </Button>
              {step < STEPS.length - 1 ? (
                <Button onClick={() => changeStep(1)} disabled={!canProceed(step)}>
                  Next<ChevronRight className="h-4 w-4 ml-1" />
                </Button>
              ) : (
                <Button onClick={handleCreate} disabled={isCreating || !canProceed(step)}>
                  {isCreating ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Creating...</>
                  ) : (
                    <><Swords className="h-4 w-4 mr-2" />Create Tournament</>
                  )}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </SidebarLayout>
  )
}
