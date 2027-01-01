import { ImageResponse } from 'next/og'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { getFormatById } from '@/lib/formats'
import { roomCodes } from '@/lib/room-utils'

const CACHE_HEADERS = { 'Cache-Control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=60' }

const STATUS_LABEL: Record<string, string> = {
  setup: 'Open for players',
  active: 'Drafting now',
  paused: 'Paused',
  completed: 'Finished',
}

interface InviteSummary {
  code: string
  formatName: string
  draftType: string
  maxTeams: number
  joined: number
  status: string
}

/**
 * Read-only, service-role lookup of the public bits of a draft invite. Only
 * format, type, seat counts and status leave this function: no names, no ids.
 */
async function lookupInvite(code: string): Promise<InviteSummary | null> {
  try {
    const { data } = await createServiceRoleClient()
      .from('drafts')
      .select('status, format, max_teams, formatId:settings->>formatId, teams(id)')
      .in('room_code', roomCodes(code))
      .is('deleted_at', null)
      .maybeSingle()
    const draft = data as unknown as {
      status: string; format: string; max_teams: number; formatId: string | null; teams: { id: string }[]
    } | null
    if (!draft) return null
    return {
      code: code.toUpperCase(),
      formatName: (draft.formatId && getFormatById(draft.formatId)?.name) || 'Custom format',
      draftType: draft.format === 'auction' ? 'Auction' : 'Snake',
      maxTeams: draft.max_teams,
      joined: draft.teams?.length ?? 0,
      status: STATUS_LABEL[draft.status] ?? draft.status,
    }
  } catch {
    return null
  }
}

export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get('code')?.trim() ?? ''
  const code = /^[a-z0-9]{6}$/i.test(raw) ? raw : null
  const info = code ? await lookupInvite(code) : null

  const headline = info ? `${info.formatName} · ${info.draftType} draft` : 'Join a Pokémon draft'
  const detail = info
    ? `${info.joined}/${info.maxTeams} seats · Join with code ${info.code}`
    : 'Snake and auction drafts with your friends'

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)',
          fontFamily: 'system-ui, sans-serif',
          padding: 60,
        }}
      >
        <div
          style={{
            display: 'flex',
            width: 96,
            height: 96,
            borderRadius: '50%',
            overflow: 'hidden',
            flexDirection: 'column',
            marginBottom: 28,
            border: '4px solid white',
          }}
        >
          <div style={{ flex: 1, background: '#dc2855', display: 'flex' }} />
          <div style={{ height: 6, background: '#1a1a2e', display: 'flex' }} />
          <div style={{ flex: 1, background: 'white', display: 'flex' }} />
        </div>

        {info && (
          <div
            style={{
              display: 'flex',
              padding: '6px 20px',
              borderRadius: 9999,
              background: 'rgba(59, 130, 246, 0.2)',
              border: '2px solid rgba(59, 130, 246, 0.6)',
              color: '#93c5fd',
              fontSize: 20,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '2px',
              marginBottom: 18,
            }}
          >
            {info.status}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            fontSize: headline.length > 34 ? 50 : 62,
            fontWeight: 800,
            color: 'white',
            letterSpacing: '-1.5px',
            textAlign: 'center',
            maxWidth: '95%',
          }}
        >
          {headline}
        </div>

        <div style={{ display: 'flex', fontSize: 32, color: '#cbd5e1', marginTop: 18, textAlign: 'center' }}>
          {detail}
        </div>

        <div style={{ display: 'flex', fontSize: 22, color: '#94a3b8', marginTop: 36 }}>draftpokemon.com</div>
      </div>
    ),
    { width: 1200, height: 630, headers: CACHE_HEADERS },
  )
}
