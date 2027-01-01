'use client'

import { useCallback, useEffect, useState, type MouseEvent } from 'react'
import { Link2, MessageSquare, Share2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { notify } from '@/lib/notifications'
import { analytics } from '@/lib/analytics'

interface InviteShareButtonProps {
  draftId: string
  roomCode: string
  /** Display name of the competitive format, e.g. "Champions Reg M-D". */
  formatName?: string
  /** 'snake' | 'auction' */
  draftType?: string
  maxTeams: number
  /** Joined teams, when the caller knows it. */
  seatsFilled?: number
}

export function inviteUrl(origin: string, roomCode: string): string {
  return `${origin}/join-draft?code=${encodeURIComponent(roomCode.toUpperCase())}`
}

/** Multi-line message for Discord; the bare link on its own line unfurls the OG card. */
export function discordInviteText(p: {
  url: string
  roomCode: string
  formatName?: string
  draftType?: string
  maxTeams: number
  seatsFilled?: number
}): string {
  const type = p.draftType ? `${p.draftType.charAt(0).toUpperCase()}${p.draftType.slice(1)} draft` : 'Draft'
  const seats = p.seatsFilled != null ? `${p.seatsFilled}/${p.maxTeams} seats filled` : `${p.maxTeams} seats`
  return [
    `**Join my Pokémon draft!**`,
    `${p.formatName ? `${p.formatName} · ` : ''}${type} · ${seats}`,
    `Room code: \`${p.roomCode.toUpperCase()}\``,
    `You need a free account to join.`,
    p.url,
  ].join('\n')
}

export function InviteShareButton({ draftId, roomCode, formatName, draftType, maxTeams, seatsFilled }: InviteShareButtonProps) {
  const [canShare, setCanShare] = useState(false)

  useEffect(() => {
    // Native share sheet only on touch devices; desktop share dialogs are clumsy.
    setCanShare(
      typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches,
    )
  }, [])

  const build = useCallback(() => {
    const url = inviteUrl(window.location.origin, roomCode)
    return { url, text: discordInviteText({ url, roomCode, formatName, draftType, maxTeams, seatsFilled }) }
  }, [roomCode, formatName, draftType, maxTeams, seatsFilled])

  const copy = useCallback(
    async (e: MouseEvent, channel: 'link' | 'discord') => {
      e.stopPropagation()
      const { url, text } = build()
      try {
        await navigator.clipboard.writeText(channel === 'link' ? url : text)
        analytics.inviteCopied({ draftId, roomCode, channel })
        notify.success(channel === 'link' ? 'Invite link copied' : 'Discord invite copied')
      } catch {
        notify.error('Could not copy', 'Copy the room code instead: ' + roomCode.toUpperCase())
      }
    },
    [build, draftId, roomCode],
  )

  const share = useCallback(
    async (e: MouseEvent) => {
      e.stopPropagation()
      const { url } = build()
      try {
        await navigator.share({ title: 'Join my Pokémon draft', text: `Room code ${roomCode.toUpperCase()}`, url })
        analytics.inviteCopied({ draftId, roomCode, channel: 'native_share' })
      } catch {
        // User closed the share sheet; nothing to do.
      }
    },
    [build, draftId, roomCode],
  )

  return (
    <div className="flex flex-wrap gap-2" data-invite-share>
      {canShare && (
        <Button type="button" size="sm" variant="default" onClick={share}>
          <Share2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Share invite
        </Button>
      )}
      <Button type="button" size="sm" variant="outline" onClick={(e) => copy(e, 'link')}>
        <Link2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
        Copy invite link
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={(e) => copy(e, 'discord')}>
        <MessageSquare className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
        Copy for Discord
      </Button>
    </div>
  )
}
