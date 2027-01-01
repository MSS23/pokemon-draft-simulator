'use client'

/**
 * Player profile: display name, nationality flag, career record, titles won, and
 * season-by-season history with each drafted team. The database decides who may read
 * it (Settings, migration 071); a hidden player and an unknown id get the same page.
 * Visitors see the seasons of public leagues only, players their private ones too.
 */

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { SeasonHistory } from '@/components/profile/SeasonHistory'
import { useAuth } from '@/contexts/AuthContext'
import { friendlyError } from '@/lib/friendly-error'
import { PlayerProfileService, type PlayerCareer } from '@/lib/player-profile-service'
import { readProfileVisibility } from '@/lib/my-profile'
import { countryFlag, countryName } from '@/lib/countries'
import { ArrowLeft, Trophy, Swords, Medal } from 'lucide-react'

const SEEN_BY = {
  public: 'Anyone with the link can see this page.',
  league_only: 'Only you and signed-in people who share a draft or league with you can see this page.',
  private: 'Only you can see this page.',
}

export default function PlayerProfilePage() {
  const params = useParams()
  const router = useRouter()
  const userId = params.userId as string
  const { user, loading: authLoading } = useAuth()
  const viewerId = user?.id
  const publicOnly = viewerId !== userId

  const [career, setCareer] = useState<PlayerCareer | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [seenBy, setSeenBy] = useState<string | null>(null)

  useEffect(() => {
    if (!userId || authLoading) return
    // What one account may see never stays on screen, or arrives late, for the next one.
    let current = true
    setLoading(true)
    setCareer(null)
    setError(null)
    setSeenBy(null)
    PlayerProfileService.getCareer(userId, { publicOnly })
      .then(data => { if (current) setCareer(data) })
      .catch(err => { if (current) setError(friendlyError(err, 'Failed to load player')) })
      .finally(() => { if (current) setLoading(false) })
    if (!publicOnly) {
      readProfileVisibility()
        .then(v => { if (current) setSeenBy(SEEN_BY[v ?? 'public']) })
        .catch(() => { if (current) setSeenBy('Could not check who can see this page.') })
    }
    return () => { current = false }
  }, [userId, viewerId, publicOnly, authLoading])

  if (loading) {
    return (
      <SidebarLayout>
        <LoadingScreen title="Loading..." waitingForSignIn={authLoading} />
      </SidebarLayout>
    )
  }

  if (error || !career || (!career.profile && career.seasons.length === 0)) {
    return (
      <SidebarLayout>
        <div className="min-h-[60vh] flex items-center justify-center p-4">
          <Card className="max-w-sm w-full">
            <CardContent className="pt-6 text-center space-y-3">
              <h1 className="section-heading">{error ? 'Player not loaded' : publicOnly ? 'Player not found' : 'No profile yet'}</h1>
              <p className="text-sm text-muted-foreground">
                {error || (publicOnly
                  ? 'There is no player at this address, or their profile is not visible to you.'
                  : 'Save your profile in Settings to fill this page.')}
              </p>
              <Button variant="outline" size="sm" onClick={() => router.back()}>
                <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />
                Back
              </Button>
            </CardContent>
          </Card>
        </div>
      </SidebarLayout>
    )
  }

  const displayName = career.profile?.displayName || 'Trainer'
  const initials = displayName[0]?.toUpperCase() || 'T'
  const nationality = career.profile?.nationality
  const { wins, losses, draws } = career.record
  const games = wins + losses + draws
  const winRate = games > 0 ? Math.round(((wins + draws * 0.5) / games) * 100) : null

  return (
    <SidebarLayout>
      <div className="page-reading space-y-4 sm:space-y-6">
        {seenBy && (
          <p className="text-sm text-muted-foreground">
            {seenBy} Seasons from private drafts are shown to you only. <Link href="/settings" className="underline">Change in Settings</Link>
          </p>
        )}

        {/* Player header */}
        <Card>
          <CardContent className="p-[var(--card-pad)]">
            <div className="flex items-start gap-5">
              <Avatar className="w-20 h-20 ring-4 ring-primary/10 shrink-0">
                <AvatarImage src={career.profile?.avatarUrl || ''} />
                <AvatarFallback className="bg-primary text-primary-foreground text-2xl font-bold">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <h1 className="page-title flex items-center gap-2">
                  {displayName}
                  {nationality && (
                    <span title={countryName(nationality)} className="text-2xl leading-none">
                      {countryFlag(nationality)}
                    </span>
                  )}
                </h1>
                {career.profile?.username && career.profile.username !== displayName && (
                  <p className="text-sm text-muted-foreground">@{career.profile.username}</p>
                )}
                {nationality && (
                  <p className="text-xs text-muted-foreground mt-0.5">{countryName(nationality)}</p>
                )}
                {career.profile?.bio && (
                  <p className="text-sm text-muted-foreground leading-relaxed mt-2">{career.profile.bio}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Career stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card>
            <CardContent className="p-4 text-center">
              <div className="flex justify-center mb-2">
                <div className="h-8 w-8 rounded-lg bg-blue-500/10 flex items-center justify-center">
                  <Swords className="h-4 w-4 text-blue-500" />
                </div>
              </div>
              <p className="text-3xl font-bold tracking-tight tabular-nums leading-none">
                {games > 0 ? `${wins}-${losses}${draws > 0 ? `-${draws}` : ''}` : '-'}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">Career Record</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 text-center">
              <div className="flex justify-center mb-2">
                <div className="h-8 w-8 rounded-lg bg-emerald-500/10 flex items-center justify-center">
                  <Medal className="h-4 w-4 text-emerald-500" />
                </div>
              </div>
              <p className="text-3xl font-bold tracking-tight tabular-nums leading-none">
                {winRate !== null ? `${winRate}%` : '-'}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">Win Rate</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 text-center">
              <div className="flex justify-center mb-2">
                <div className="h-8 w-8 rounded-lg bg-yellow-500/10 flex items-center justify-center">
                  <Trophy className="h-4 w-4 text-yellow-500" />
                </div>
              </div>
              <p className="text-3xl font-bold tracking-tight tabular-nums leading-none">{career.titles}</p>
              <p className="text-xs text-muted-foreground mt-0.5">Titles Won</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 text-center">
              <div className="flex justify-center mb-2">
                <div className="h-8 w-8 rounded-lg bg-violet-500/10 flex items-center justify-center">
                  <Trophy className="h-4 w-4 text-violet-500" />
                </div>
              </div>
              <p className="text-3xl font-bold tracking-tight tabular-nums leading-none">{career.leaguesPlayed}</p>
              <p className="text-xs text-muted-foreground mt-0.5">Leagues Played</p>
            </CardContent>
          </Card>
        </div>

        {/* Season-by-season history with drafted teams */}
        <SeasonHistory seasons={career.seasons} />

      </div>
    </SidebarLayout>
  )
}
