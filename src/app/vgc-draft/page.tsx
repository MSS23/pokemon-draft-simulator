import { VgcDraft } from '@/components/picks-bans/VgcDraft'
import { isValidRoomCode, normalizeRoomCode } from '@/lib/room-utils'

export default async function VgcDraftPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { room } = await searchParams
  const code = normalizeRoomCode(typeof room === 'string' ? room : '')
  return <VgcDraft roomCode={isValidRoomCode(code) ? code : null} />
}
