import { headers } from 'next/headers'
import { MockDraft } from '@/components/mock-draft/MockDraft'
import { initialPracticeSlot, MOCK_STORAGE_KEY } from '@/lib/mock-draft/slot'
import { starterMock } from '@/lib/mock-draft/starter'
import { restoringScript } from '@/lib/restoring'

export default async function MockDraftPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [query, requestHeaders] = await Promise.all([searchParams, headers()])
  const first = (name: string) => [query[name]].flat()[0] ?? null
  const quick = first('quick') === '1'
  const instant = quick || first('start') === '1'
  const slot = initialPracticeSlot(first('slot'))
  const seat = quick && slot === 'random' ? '1' : slot
  return (
    <>
      <script nonce={requestHeaders.get('x-nonce') ?? undefined} dangerouslySetInnerHTML={{ __html: restoringScript('localStorage', MOCK_STORAGE_KEY) }} />
      <MockDraft slot={first('slot')} instant={instant} starter={instant && seat !== 'random' ? await starterMock(seat) : null} />
    </>
  )
}
