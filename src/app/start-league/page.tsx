import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { LeagueWizard } from '@/components/start-league/LeagueWizard'
import { restoringScript } from '@/lib/restoring'
import { signedInOnServer } from '@/lib/server-signed-in'
import { WIZARD_KEY } from '@/lib/wizard-storage'

export const metadata: Metadata = {
  title: 'Start a Pokémon draft league',
  description: 'Set up a Pokémon draft league in three steps: format, draft and invite link.',
  alternates: { canonical: '/start-league' },
}

export default async function StartLeaguePage() {
  const [signedIn, requestHeaders] = await Promise.all([signedInOnServer(), headers()])
  return (
    <>
      <script nonce={requestHeaders.get('x-nonce') ?? undefined} dangerouslySetInnerHTML={{ __html: restoringScript('sessionStorage', WIZARD_KEY) }} />
      <SidebarLayout><LeagueWizard signedIn={signedIn} /></SidebarLayout>
    </>
  )
}
