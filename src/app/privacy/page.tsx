import Link from 'next/link'

// PERF-03: ISR — static content revalidates every 24 hours
export const revalidate = 86400

export const metadata = { title: 'Privacy Policy', alternates: { canonical: '/privacy' } }

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-background">
      <div className="page-reading text-sm leading-relaxed [&_h1]:text-xl sm:[&_h1]:text-2xl [&_h1]:font-bold [&_h1]:tracking-tight [&_h1]:mb-1 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:mt-8 [&_h2]:mb-2 [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3 [&_ul]:space-y-1">
        <h1>Privacy Policy</h1>
        <p className="text-muted-foreground">Last updated: January 2027</p>

        <h2>1. Data We Collect</h2>
        <h3>Account Data</h3>
        <ul>
          <li><strong>Email &amp; sign-in credentials</strong> (if you create an account) — handled by our authentication provider, Clerk. We never see or store your password.</li>
          <li><strong>Display name</strong> — chosen by you, visible to other draft participants.</li>
        </ul>

        <h3>Guest Sessions</h3>
        <ul>
          <li>A random guest ID (<code>guest-&lt;uuid&gt;</code>) issued by our server and stored in an httpOnly cookie (<code>guest-session-id</code>, expires after 30 days). It is not readable by page scripts.</li>
          <li>No personal information is collected for guest users.</li>
        </ul>

        <h3>Draft &amp; League Data</h3>
        <ul>
          <li>Draft rooms, team names, Pokémon picks, bid history, wishlist items, match results.</li>
          <li>Room codes and participation records linking you to drafts.</li>
        </ul>

        <h3>Technical Data</h3>
        <ul>
          <li><strong>Error reports</strong> — when error monitoring is enabled, sent to Sentry for debugging (stack traces, browser info, URL). Identifiers and tokens are scrubbed before sending.</li>
          <li><strong>Usage statistics</strong> — which pages are opened and which actions are used (for example &quot;draft started&quot;), sent to PostHog with your browser type and connection data. If you are signed in they are linked to your account ID, never to your name or email. PostHog stores nothing on your device and does not record your screen.</li>
          <li><strong>Feedback</strong> — messages you submit with the feedback button are forwarded to a private Discord channel so we can read them.</li>
          <li><strong>Pick alerts</strong> — if you turn them on for a device, we save its push address and send a short alert without names through your browser&apos;s push service (Google, Apple, Mozilla or Microsoft). Your account ID is kept on the device meanwhile. Turning alerts off or signing out removes both.</li>
          <li><strong>Abuse limits</strong> — we count some requests (for example creating a draft) per account or connection. Only a scrambled code is stored, never your IP address, and it is removed after the limit has passed.</li>
          <li><strong>Connection timestamps</strong> — <code>last_seen</code> used for online/offline status during drafts.</li>
        </ul>

        <h2>2. How We Use Your Data</h2>
        <ul>
          <li>To provide the drafting and league management service.</li>
          <li>To show real-time draft state to all participants.</li>
          <li>To track error reports, see which features are used and improve the Service.</li>
        </ul>

        <h2>3. Data Storage</h2>
        <p>All data is stored in Supabase (PostgreSQL) with Row Level Security policies. Data is hosted in Supabase&apos;s cloud infrastructure. We do not sell, share, or rent your data to third parties.</p>

        <h2>4. Cookies &amp; Local Storage</h2>
        <p>We use these first-party cookies, which are needed for the Service to work:</p>
        <ul>
          <li>Clerk session cookies, which keep you signed in.</li>
          <li>The httpOnly guest session cookie (<code>guest-session-id</code>) for guest users.</li>
        </ul>
        <p>We use browser localStorage for:</p>
        <ul>
          <li>Theme preference (<code>pokemon-draft-theme</code>)</li>
          <li>Guest display name and draft participation records (display data only)</li>
          <li>Image display, sound and pick alert preferences</li>
          <li>Work in progress: mock drafts, draft and league setup, match reports you have not sent, and your private match prep and notes</li>
          <li>Notices you have closed, and markers so the same action is not counted twice in our statistics</li>
        </ul>
        <p>We do not use advertising or tracking cookies.</p>

        <h2>5. Third-Party Services</h2>
        <ul>
          <li><strong>Clerk</strong> — account sign-up, sign-in, and session management.</li>
          <li><strong>Supabase</strong> — database and real-time features.</li>
          <li><strong>Sentry</strong> — error tracking and monitoring (when enabled).</li>
          <li><strong>PostHog</strong> — usage statistics, sent to its EU servers.</li>
          <li><strong>Discord</strong> — receives feedback messages you choose to submit.</li>
          <li><strong>PokéAPI / Pokémon Showdown</strong> — Pokémon data and sprite images (no user data sent).</li>
          <li><strong>Vercel</strong> — hosting and deployment.</li>
        </ul>

        <h2>6. Data Retention</h2>
        <ul>
          <li>Active draft and league data is retained as long as the draft/league exists.</li>
          <li>Inactive draft data may be deleted after 90 days.</li>
          <li>Account data is retained until you delete your account.</li>
        </ul>

        <h2>7. Your Rights (GDPR)</h2>
        <p>You have the right to:</p>
        <ul>
          <li><strong>Access</strong> your data — visit <Link href="/settings" className="text-primary underline">Settings</Link> to download your data.</li>
          <li><strong>Delete</strong> your account and associated data yourself from the <Link href="/settings" className="text-primary underline">Settings</Link> page.</li>
          <li><strong>Export</strong> your data in JSON format via the Settings page.</li>
        </ul>

        <h2>8. Children&apos;s Privacy</h2>
        <p>The Service is not directed at children under 13. We do not knowingly collect data from children under 13.</p>

        <h2>9. Changes to This Policy</h2>
        <p>We may update this Privacy Policy from time to time. Changes will be reflected by updating the date at the top of this page.</p>

        <h2>10. Contact</h2>
        <p>For privacy questions or requests, use the <Link href="/feedback" className="text-primary underline">feedback form</Link> and leave a way to reach you. Your message goes to us privately and is not published.</p>

        <div className="mt-8 pt-4 border-t">
          <Link href="/terms" className="text-primary underline">Terms of Service</Link>
          {' · '}
          <Link href="/" className="text-primary underline">Back to Home</Link>
        </div>
      </div>
    </div>
  )
}
