'use client'

import { useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { useAuth } from '@/contexts/AuthContext'
import { notify } from '@/lib/notifications'
import { isValidRoomCode, normalizeRoomCode } from '@/lib/room-utils'
import { friendlyError } from '@/lib/friendly-error'
import { validateName } from '@/lib/profanity'
import { createLogger } from '@/lib/logger'
import {
  Swords, ArrowLeft, Loader2, Shield,
} from 'lucide-react'

const log = createLogger('JoinTournamentPage')

export default function JoinTournamentPage() {
  const router = useRouter()
  const { user, loading: authLoading } = useAuth()
  const [roomCode, setRoomCode] = useState('')
  const [playerName, setPlayerName] = useState('')
  const [isJoining, setIsJoining] = useState(false)

  const displayName = user?.user_metadata?.display_name || user?.email?.split('@')[0] || ''

  const canJoin = isValidRoomCode(roomCode) && (playerName.trim().length > 0 || displayName.length > 0)

  const handleJoin = useCallback(async () => {
    if (!user || isJoining || !canJoin) return
    setIsJoining(true)
    try {
      const finalName = (playerName.trim() || displayName).trim();
      const nameCheck = validateName(finalName, { fieldLabel: 'Your name', maxLength: 50 });
      if (!nameCheck.ok) { notify.error('Invalid name', nameCheck.reason!); setIsJoining(false); return; }
      const response = await fetch('/api/draft/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode: roomCode.trim(),
          teamName: finalName,
          displayName: finalName,
          asSpectator: false,
        }),
      })
      const result = await response.json().catch(() => ({})) as { leagueId?: string; error?: string; asSpectator?: boolean }
      if (!response.ok) throw new Error(result.error || 'Could not join tournament')
      if (!result.leagueId) throw new Error('Tournament lobby could not be resolved')
      // The join RPC downgrades to spectator when the room is full or already started
      if (result.asSpectator) {
        notify.info('Joined as spectator', 'The tournament is full or has already started, so you are watching, not playing.')
      } else {
        notify.success('Joined!', 'You\'re in the tournament')
      }
      router.push(`/tournament/${result.leagueId}`)
    } catch (err) {
      log.error('Failed to join tournament:', err)
      notify.error('Failed', friendlyError(err, 'Could not join tournament'))
    } finally {
      setIsJoining(false)
    }
  }, [user, roomCode, playerName, displayName, router, isJoining, canJoin])

  if (authLoading) {
    return (
      <SidebarLayout>
        <div className="min-h-[65dvh] flex items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </SidebarLayout>
    )
  }

  if (!user) {
    return (
      <SidebarLayout>
        <div className="min-h-[65dvh] flex items-center justify-center p-4">
          <Card className="max-w-md w-full">
            <CardContent className="pt-8 pb-6 space-y-3">
              <div className="flex items-center gap-2 font-semibold text-lg">
                <Shield className="h-6 w-6 text-yellow-500" />Sign In Required
              </div>
              <p className="text-sm text-muted-foreground">Sign in to join a tournament.</p>
              <div className="flex gap-3">
                <Button variant="outline" onClick={() => router.push('/')} className="flex-1 min-h-11">Go Back</Button>
                <Button onClick={() => router.push('/sign-in?redirect_url=%2Fjoin-tournament')} className="flex-1 min-h-11">Sign In</Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </SidebarLayout>
    )
  }

  return (
    <SidebarLayout>
      <div className="max-w-md mx-auto px-4 py-5 sm:py-8">
        <div className="flex items-center gap-3 mb-6">
          <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label="Back to dashboard" onClick={() => router.push('/dashboard')}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Join Tournament</h1>
            <p className="text-sm text-muted-foreground">Enter the six-character code from the host.</p>
          </div>
        </div>

        <Card>
          <CardContent className="p-4 sm:p-6">
            <form className="space-y-5" onSubmit={event => { event.preventDefault(); void handleJoin() }}>
              <div className="space-y-2">
                <Label htmlFor="room-code">Room Code</Label>
                <Input
                  id="room-code"
                  value={roomCode}
                  onChange={e => setRoomCode(normalizeRoomCode(e.target.value))}
                  placeholder="ABC123"
                  maxLength={6}
                  className="text-center text-2xl font-mono tracking-[0.3em] uppercase h-14"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  enterKeyHint="next"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="player-name">Your Name</Label>
                <Input
                  id="player-name"
                  className="min-h-11"
                  enterKeyHint="go"
                  maxLength={50}
                  value={playerName}
                  onChange={e => setPlayerName(e.target.value)}
                  placeholder={displayName || 'Enter your name'}
                />
              </div>

              <Button
                className="w-full min-h-12"
                type="submit"
                disabled={isJoining || !canJoin}
              >
                {isJoining ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Joining...</>
                ) : (
                  <><Swords className="h-4 w-4 mr-2" />Join Tournament</>
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </SidebarLayout>
  )
}
