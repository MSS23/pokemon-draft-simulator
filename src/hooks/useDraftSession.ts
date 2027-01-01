import { useMemo, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { UserSessionService } from '@/lib/user-session'

export type ViewerRole = 'host' | 'participant' | 'spectator' | 'lobby'

export interface DraftSessionResult {
  userId: string
  isHost: boolean
  isSpectator: boolean
  isAdmin: boolean
  /** Auth modal for join-from-link flow */
  showJoinAuthModal: boolean
  setShowJoinAuthModal: (v: boolean) => void
  isJoiningFromLink: boolean
  setIsJoiningFromLink: (v: boolean) => void
  authUser: ReturnType<typeof useAuth>['user']
  /** Derived viewer role for permission-gating */
  viewerRole: ViewerRole
}

interface UseDraftSessionParams {
  roomCode: string
  isHostParam: boolean
  isSpectatorParam: boolean
  /** Participant list from draft state, used to derive isAdmin and viewerRole */
  participants?: Array<{
    userId: string | null
    is_admin?: boolean
    team_id?: string | null
    is_host?: boolean
  }>
}

export function useDraftSession({
  roomCode,
  isHostParam,
  isSpectatorParam,
  participants,
}: UseDraftSessionParams): DraftSessionResult {
  const { user: authUser, loading } = useAuth()

  const [showJoinAuthModal, setShowJoinAuthModal] = useState(false)
  const [isJoiningFromLink, setIsJoiningFromLink] = useState(false)

  // Priority: 1) Clerk user ID, 2) stored participation, 3) stored session, 4) sessionStorage, 5) guest ID
  const userId = useMemo(() => {
    if (authUser?.id) {
      return authUser.id
    }
    // An account's id left in this browser is a hint while Clerk loads. After that, signed out, it is somebody else's.
    const usable = (id?: string) => !!id && (loading || id.startsWith('guest-'))

    const participation = UserSessionService.getDraftParticipation(roomCode?.toLowerCase() || '')
    if (participation && usable(participation.userId)) {
      return participation.userId
    }

    const currentSession = UserSessionService.getCurrentSession()
    if (currentSession && usable(currentSession.userId)) {
      return currentSession.userId
    }

    if (typeof window !== 'undefined' && roomCode) {
      const draftSessionKey = `draft-user-${roomCode.toLowerCase()}`
      const storedId = sessionStorage.getItem(draftSessionKey)
      if (storedId) {
        return storedId
      }
    }

    const guestId = `guest-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`

    if (typeof window !== 'undefined' && roomCode) {
      const draftSessionKey = `draft-user-${roomCode.toLowerCase()}`
      sessionStorage.setItem(draftSessionKey, guestId)
    }

    return guestId
  }, [authUser?.id, loading, roomCode])

  const isAdmin = useMemo(() => {
    if (!participants || !userId) return false
    const me = participants.find(p => p.userId === userId)
    return me?.is_admin === true
  }, [participants, userId])

  const viewerRole = useMemo((): ViewerRole => {
    if (!participants || !userId) return 'lobby'
    const me = participants.find(p => p.userId === userId)
    if (!me) return isSpectatorParam ? 'spectator' : 'lobby'
    if (me.is_host) return 'host'
    if (me.team_id) return 'participant'
    return 'spectator'
  }, [participants, userId, isSpectatorParam])

  return {
    userId,
    // ?isHost=true is only a hint until the participants load. After that the
    // database row decides, so a shared host URL shows no host controls to others.
    isHost: (participants?.length ?? 0) === 0 ? isHostParam : viewerRole === 'host',
    isSpectator: isSpectatorParam,
    isAdmin,
    showJoinAuthModal,
    setShowJoinAuthModal,
    isJoiningFromLink,
    setIsJoiningFromLink,
    authUser: authUser ?? null,
    viewerRole,
  }
}
