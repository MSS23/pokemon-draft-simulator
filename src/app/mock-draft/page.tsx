import { headers } from 'next/headers'
import { MockDraft } from '@/components/mock-draft/MockDraft'
import { MOCK_STORAGE_KEY } from '@/lib/mock-draft/slot'
import { restoringScript } from '@/lib/restoring'

export default async function MockDraftPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [query, requestHeaders] = await Promise.all([searchParams, headers()])
  const first = (name: string) => [query[name]].flat()[0] ?? null
  return (
    <>
      <script nonce={requestHeaders.get('x-nonce') ?? undefined} dangerouslySetInnerHTML={{ __html: restoringScript('localStorage', MOCK_STORAGE_KEY) }} />
      <MockDraft slot={first('slot')} instant={first('quick') === '1' || first('start') === '1'} />
    </>
  )
}
