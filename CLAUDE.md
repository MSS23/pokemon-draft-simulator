# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

A real-time Pokémon drafting platform for competitive tournament play ("Pokémon Champions Draft League"). Built with Next.js 15, TypeScript, Supabase, Zustand, and **Clerk authentication**. Supports snake and auction draft formats across multiple VGC regulations and Smogon tiers, plus a full **league system** (standings, schedules, trades, waivers, playoffs, commissioner tools) and **tournaments**.

> **Auth note (READ THIS FIRST):** Auth is **Clerk**, not Supabase Auth. The app forwards a Clerk token to Supabase's native Clerk third-party auth provider; its `sub` is resolved in Postgres by `public.clerk_user_id()`. The token is minted from the plain Clerk JWT template `supabase-authenticated` (`src/lib/clerk-supabase-template.ts`), whose only job is to add `role: authenticated` so PostgREST uses the `authenticated` role. Do **not** request the deprecated legacy `supabase` template (Supabase-secret signed). Every RLS policy and write RPC depends on this bridge. Guests are supported via an **httpOnly cookie** (`guest-{crypto.randomUUID()}`) issued by `/api/guest/session` — NOT via a client-generated `localStorage` id. Older sections below that describe Supabase Auth / `localStorage.guestUserId` are historical; the code has migrated. The live draft/auction/turn-timeout engine is **server-authoritative** (see "Server-authoritative draft engine" below).

**Tech Stack:**
- **Frontend**: Next.js 15 (App Router), React 18, TypeScript 5
- **State**: Zustand with subscribeWithSelector middleware
- **Database**: Supabase (PostgreSQL + Realtime)
- **Styling**: Tailwind CSS, Radix UI, Framer Motion
- **Data Fetching**: TanStack Query v5
- **Testing**: Vitest
- **Performance**: virtualized lists, optimistic updates (no working PWA, see "Offline and PWA")

**Product name in UI copy: "DraftPokemon"** (header, footer, metadata, auth, tour). Do not reintroduce "PokeDraft" or "Pokemon Draft League". The Clerk sign-in / sign-up card titles come from the `localization` prop in `src/components/providers/ClerkAppearanceProvider.tsx` (the Clerk application is still named "VGC Draft"; Clerk emails use that name until it is renamed in the Clerk dashboard). The root metadata in `src/app/layout.tsx` still says "Pokémon Champions Draft League" (owner decision pending).

**Design system layer:** `src/app/design-system.css` (imported after `globals.css` in `src/app/layout.tsx`) owns the colour tokens, three dark elevation steps (background < card < muted), the focus-visible ring on every focusable element, tabular figures and reduced-motion. Fonts: Inter (`--font-inter`, Tailwind `font-sans`) for UI and body, Sora (`--font-sora`, `font-display`) for h1-h3 and `CardTitle`. The root footer in `layout.tsx` is the site map (Play / Compete / Learn / Legal); add new top-level routes there. It shows in full on marketing and legal pages only: where `[data-app-shell]` or `[data-draft-clock]` is on the page it is one short "More pages" row (`SidebarLayout marketing` keeps the full map). Signed out, the header holds the only Sign In button (`tests/components/single-sign-in.test.tsx`). The header account control is never an empty circle: Clerk's button with the viewer's initial over it when they have no own photo (`has_photo`), Sign In when signed out, a person icon linking to `/profile` while that is not known (`tests/components/header-account.test.tsx`).

**Broadcast look (redesign phase 1):** light theme = warm off-white, dark = navy. `globals.css` holds the banner tokens (`--broadcast-*`, `--side-you`, `--side-opponent`), the `.vs-banner`, `.slant-panel` and `.slant-strip` classes and one `--type-<name>` token per type, equal to `TYPE_COLORS` in both themes. Never put text on `--side-opponent` (white on it is 3.91:1).
- `SlantedTypePanel` / `SlantedTypeStrip` (`src/components/pokemon/SlantedTypePanel.tsx`): a sprite on its two type colours. Animated by default; PNG with `still`, `animated={false}`, reduced motion or data saver (`useStillSprites`). Colours come from `panelColors()` (`src/lib/pokemon-type-colors.ts`). The panel is tall: large art across the split, then the name and `meta` on the lower band; `compact` is the sprite-only version of banners. Panels never look empty while loading: `PokemonSprite`'s `preview` shows the name's initials (`data-sprite-fallback`, no download) until the small PNG or the real image has loaded, and the PNG until the real image has; the league layout loads the type index early. The art's padding keeps it inside the leaning edges.
- `SlantedRoster` (same file; CSS `.slant-tall` and `.slant-roster`): a whole roster as tall panels, 2 across in a narrow container, 3 in a middle one, 4 to 6 from 760 px (container queries, so it also fits a card). Use it for every roster on League Teams, My team and Match preview, never chips. `faded` (Find a Pokémon) gives a panel the neutral colours and greys its art only: a grey filter over the text takes some types under 4.5:1. Points come from `pickPrice()` (`src/lib/trade-rules.ts`: "12 pts" or "Tier S").
- `VsBanner` (`src/components/league/VsBanner.tsx`): the one match header on League Home, match preview / recap, Prep, report and score. `you` turns the edges blue and red; without it they are the team colours (`getTeamColor`). Its facts line comes from `matchFacts()` and its series from `matchSeries()` (`src/lib/league-schedule-view.ts`). It is dark in both themes, so normal button variants work on it. `primary` is the one main button for that match state (full width on phones); everything else goes in `actions`, one compact row. Both names start on one line and both records share a line (subgrid), and each sprite row is labelled with its team name; from `md` a wide gap keeps the two rows apart. Leave `mons` out where the page shows both rosters itself (Match preview).
- **Prep or Record first**: `isMatchDue(match, currentWeek)` (`src/lib/league-schedule-view.ts`) decides the main button for a coach on League Home and Match preview: "Prep this match" before, "Record result" once the match is being played, its agreed time has passed, its week is over or a coach has sent a result. The other one is first in the quiet row. A midnight-UTC `scheduledDate` only marks the week (`agreedStart`).
- Tests: `tests/pokemon-type-colors.test.ts`, `tests/components/slanted-type-panel.test.tsx`, `tests/components/vs-banner.test.tsx`, `e2e/redesign-phase1.gate.ts` (twelve screens at six widths in both themes, screenshots and two walkthrough videos; `mockLeague(page, { commissioner: true })` makes the viewer the commissioner), `e2e/redesign-phase2a.gate.ts` (League Home, Teams, My team and Match preview at the same widths: rosters of 10 to 12, every sprite loaded and visible, no art cut by a slanted edge, tall panels, no sideways scroll, no empty panel while the image hosts are slow, clips `phase2a-desktop.webm` and `phase2a-phone.webm`; `mockLeague(page, { signedIn: true })` with `stubClerk` makes the viewer a signed-in coach, `currentWeek` moves the league on).

**App shell:** `SidebarLayout` = `Sidebar` (232 px, from `lg`), the menu sheet below `lg` (`MobileSidebar`, same list plus "More") and `MobileBottomNav` on phones (Home, Browse, New, Leagues, You; hidden in draft rooms, `/match/` and `/spectate/`). On a phone page with that bar (`data-app-nav`) the menu leaves out the five entries the bar has (`ON_PHONE_BAR` in `Sidebar.tsx`); give a new bar entry the same class. League pages are inside it (`src/app/league/[id]/layout.tsx`). The header is `--app-header-height` (56 px, `APP_HEADER_PX` in `team-hq/ui.tsx`); use the variable for sticky offsets, and `--mobile-nav-height` for bars above the phone nav. One sidebar entry per destination (`tests/components/sidebar-leagues-active.test.tsx`). "My leagues" shows at most five with a status line from `leagueEntry()` (`src/lib/my-leagues.ts`, tests `tests/my-leagues.test.ts`); a red dot means the viewer has to act.

**UI conventions:** type chips on an official type colour take their text colour from `getTypeTextColor()` (`src/utils/pokemon.ts`), never a fixed `text-white`. Text on a team colour (`TEAM_COLORS[].hex`) takes its colour from `readableTextColor()` (`src/utils/team-colors.ts`). White text needs a background of `green-600` / `yellow-700` or darker (white on `green-500`, `yellow-500` and `amber-500` is below 3:1). The dark `--destructive` token is `0 72% 51%` so `text-destructive` is readable on the dark background. `e2e/route-sweep.spec.ts` fails on dark-mode text below 3:1. Page titles use `.page-title` and section headings `.section-heading`; page wrappers use `.page-narrow` / `.page-reading` / `.page-container` / `.page-wide`; card padding is `p-[var(--card-pad)]` (all in `src/app/globals.css`). Home hero, OBS broadcast, recap and the live draft room are excepted. `<main>` in `src/app/layout.tsx` gets bottom padding at `md`+ while the floating Feedback button (`data-feedback-fab`) is on the page, so the last row scrolls clear of it. `/profile` league numbers come from `LeagueService.getUserLeagueStandings`, the same source as `/dashboard`. Headline counts must agree across `/dashboard`, `/profile` and `/history`: drafts exclude tournament placeholders (`isTournamentPlaceholder`), `/history` counts completed drafts only and labels it so, and titles use `isLeagueTitle()` (`src/lib/player-profile-service.ts`; leading a running league is not a title). `/lobby` shows a full setup draft as "Full" with a Watch button. A league team's colour is its position in the league's team list (`TEAM_COLORS` / `getTeamColor(index)` in `src/utils/team-colors.ts`) on every league page; do not colour by rank or use the broadcast palette in `src/lib/team-colors.ts` there. `e2e/route-sweep.spec.ts` also fails on dead controls (an enabled button with no React handler, a link with an empty or `#` href).

## Operations

- **Deploy** only as in [AGENTS.md](AGENTS.md) (remote build, `--skip-domain`, check, promote). A prebuilt Windows build broke production on 28 Dec 2026. `vercel.json` runs functions in `arn1` (Stockholm), next to the database (`eu-north-1`).
- **Database**: production has every migration up to 067 (2027-01-01); 068 to 075 wait for the owner's yes ([ledger](docs/ops/migration-ledger.md)). Keep the fallbacks for 068 and 069 until then.
- **Health**: `GET /api/health` answers 503 when the database does not respond; it calls no other site. Point the uptime monitor at it.
- **Errors**: `createLogger().error` ends in `console.error`, which the server and edge Sentry configs capture. `scrubConsoleEvent` (`src/lib/sentry-console.ts`) sends only the scope and message text, never the logged context or console breadcrumbs; read the details in the Vercel logs. Nothing is reported while `NEXT_PUBLIC_SENTRY_DSN` is unset.
- **Offline and PWA**: `PWAProvider` is not mounted and the service worker does not install in production (`/_next/app-build-manifest.json` is a 404), so the service worker caching described under Matchup Prep does not run; only the localStorage snapshots do. Do not promise offline use.
- **Account export** (`/api/user/export`) must list every table that holds personal data; add new ones there and in `delete_user_data`. It never holds another coach's Discord id or team sheet (co-owned teams and hosted drafts included). It reads through `readAll` / `readAllFor` (pages by primary key, 100 ids per request) and any failed page fails the whole export; only `auto_draft_opt_ins` may be missing (before 069).
- **API routes** are wrapped in `guarded(scope, handler)` (`src/lib/api-guard.ts`): a thrown error becomes a JSON 503 and its cause goes to the log only. Check `error` from every Supabase read before acting on "no rows". Server Supabase clients stop after 10 s (`DB_TIMEOUT_MS`) and return `{ error }`; use `withTimeout` for Clerk SDK calls.
- **Analytics** (`src/lib/analytics.ts`): PostHog runs with `persistence: 'memory'` and no session recording, so it stores nothing on the device and needs no cookie prompt. `before_send` cuts everything after `?` or `#` from every address; still never put a name in a URL. `/privacy` says so: change both together. A new outside service or stored key goes on `/privacy` too.
- **Page metadata**: give a new public page `pageMetadata(path, title, description)` (`src/lib/seo/format-content.ts`; a client page needs a `layout.tsx`) and a line in `src/app/sitemap.ts`.
- **Cron** (`/api/cron/draft-tick`): `maxDuration = 60`, 10 drafts at a time for at most 25 s from a random start, then league upkeep; the reply has `failed` and `unfinished`. `processDraftTick` throws when state cannot be read. A pick that lands after the 25 s is announced too.
- **Missing settings**: `GET /api/monitoring` with the `CRON_SECRET` bearer lists unset ones in `missingConfig`; add new optional ones to `missingOptionalEnv()`. Deleting a user in Clerk removes their data only when `/api/webhooks/clerk` has `CLERK_WEBHOOK_SIGNING_SECRET`.
- Outbound proxies (`/api/pokepaste`, `/api/sheets`) read bodies with `readCapped` (`src/lib/read-capped.ts`), a timeout and `redirect: 'manual'`.

## Speed rules

Load times of the main screens on a slow phone: `e2e/perf.gate.ts` (measures only with `PERF=1`), results in [docs/perf/load-times.md](docs/perf/load-times.md). Measure before and after in the same session.
- **Shared code:** everything `src/app/layout.tsx` imports is downloaded on every page. Never import `posthog-js`, `@sentry/nextjs`, `sentry-client.ts`, `my-leagues.ts` or `TourGuide` statically from the layout, header or sidebar. Use `whenIdle` (`src/lib/when-idle.ts`), `reportError` (`src/lib/report-error.ts`) and `LazyMenu` (`src/components/ui/lazy-menu.tsx`).
- **Errors:** `src/instrumentation-client.ts` only catches early errors; the Sentry setup and scrubbers are in `src/lib/sentry-client.ts`, loaded when the page is idle or on the first error. `report-error.ts` keeps up to 20 early errors in memory until then.
- **Lazy parts:** every `dynamic()` ends in `.then(m => m.X, loadFailed)` (`src/components/ui/load-failed.tsx`), or one lost download takes the page down; decoration returns null. Tested in `tests/components/load-failed.test.tsx`.
- **Small imports:** `normalizePokemonName` comes from `pokemon-key.ts` and `shownReplayUrl` from `replay-url.ts`, never from the parsers. A server page never imports a constant from a file that reaches `'use client'` code. Use `next/navigation`: `next/router` is aliased away in the client build, so check sign-in after a Clerk upgrade. Clerk's dark theme is a copy in `ClerkAppearanceProvider` (`app-toaster.test.tsx` fails when the package changes). Toasts load through `AppToaster` after hydration.
- **Quick mock draft:** `starterMock` (`src/lib/mock-draft/starter.ts`) builds the board on the server, and a saved mock replaces it before paint. Sprites in server HTML must be `small` and lazy, because GIFs there delay the scripts. The confirm box lies over the turn box and never moves the list.
- **League page reads:** pass what the page already has to `LeagueService` (`getStandings(id, schedule | null)`, `getStandingsMatchData(id, schedule)`, `getSiblingConference(id, league)`, `isLeagueCommissioner(id, user, league)`) and `draftId` to `LeagueNav`; never read the league twice on one page. Cards below the fold read when `useNearScreen` says so. `NearScreen` (`src/components/league/NearScreen.tsx`) mounts its children near the screen: give it a `min-h`, and stub IntersectionObserver in tests (happy-dom's never fires). Read statuses of several teams with one `getPickStatuses(leagueId, pickIds)`. Cached league queries use `staleTime: 0`. `useNearScreen` also mounts its cards on `beforeprint`. A failed read is an error with a retry, never an empty roster or 0–0.
- **League page bundles:** never import `team-builder`, `matchup-calc` or `league-rules/schema` values directly in a league page; use `prep/build-items` and `useLeagueRules`. `LEAGUE_RULES_OFF` must equal `readLeagueRules({})` (tested).
- **Prep:** import `@smogon/calc` only from the Damage calc code; elsewhere `@smogon/calc/dist/data/*`. Calc state is in `src/lib/prep/calc-state.ts`, the trainer's server schema in `trainer-schema.ts`.
- **Draft room:** only `RoomClock` / `ClockValue` read the room clock; never pass seconds through `page.tsx`. `RoomPool` is memoised: give it stable props. `useLotClock` is the only countdown of a lot and `AuctionTimer` takes its seconds; expiry (lot and turn) is armed again when a corrected clock gives time back. `useWishlistSync` takes `drafts.id`, never the room code. `AuctionTimer` is never lazy: it asks the server to close a lot. `RoomSkeleton` has the live room's heights and holds the preloads; change both together. `env.ts` has no zod, because it ships to every page.
- **Reading before Clerk answers** (`src/lib/clerk-supabase-token.ts`): only plain reads skip the wait, and only when every `__client_uat*` cookie is `0` on a live instance with no `__session*` cookie. A missing cookie, writes, RPCs and Realtime wait. If Clerk then reports a session, `checkSignedOutReads` reloads the page once.
- **Layout on mount:** `useMeasuredHeight` must not read a height on mount; the ResizeObserver reports it before paint. `countries()` is a function: call it only where the list is shown.
- **Spectator pool:** keep the props of `SpectatorDraftGrid` stable, because the page re-renders every second. Cards after the first 20 use `content-visibility`.
- **Endless animations:** transform or opacity only, and never directly on an `<svg>`; animate a wrapper.
- **Images:** the Next image optimiser is off (`images.unoptimized`; `/_next/image` is a 404), because anyone could run up its cost.
- **Data files:** a file in `public/data` with a hash in its name is cached for a year, so never change one in place. On the server, `server-format-pool.ts` reads each once per instance: never change the returned objects.
- **Database reads:** a SELECT policy on a table with `draft_id` uses `draft_id = ANY ((SELECT my_draft_ids())::uuid[]) OR can_view_draft(draft_id)` (075). Keep `my_draft_ids` equal to the member part of `can_view_draft`.
- **Cron:** `src/lib/draft-sweep.ts` decides which running drafts the sweep skips. A new reason for the server to act on a draft must be added to `nothingDue`.

## Input, waits and room creation

- **Unsent input** (`src/lib/unsent-input.ts`): per account in localStorage (`unsent:<account>:...`), cleared once sent, read back through a validator (`readSetup`, `readGames`). Never store a password or webhook there. After sending, call `clearSent(...)` (clears only what was sent), never `saveUnsent(..., null)`. Match reports are read only by `readReport` (`src/lib/unsent-report.ts`); `base` is the submission the report was based on, and a newer one is never overwritten unless the coach chooses to. The live scorer keeps only the chosen scorer (`unsent:<user>:scorer:<matchId>`); each KO is saved at once.
- **Room creation:** `createRoomOnce` (`src/lib/room-create.ts`) gives identical requests one row id. The row a route writes last (host participant, league) marks a room as finished: keep it last. A room is keyed by attempt token plus the whole request, password included. After the last insert, roll back only when `wasRejected(error)`; otherwise `readFinished`, else `stillCreating()`. A draft is inserted private and `answerWith` publishes it once it is finished. Keep `maxDuration` (30 s) below `ABANDONED_MS` (40 s). Every create form sends `attemptToken(...)`, calls `attemptDone(...)` after a success and keeps its button disabled then.
- **Waits on Clerk:** never without a limit. Use `useLate(loading)` or `<LoadingScreen waitingForSignIn>`. `UserSessionService` stores and returns guest ids only; an account id comes from Clerk, so use `useViewerId()`.
- **League robots:** `leagueRobots(id)` indexes public leagues only. Private, missing and failed answers stay identical.
- **Settings page:** saves only fields changed in this tab; `chosenVisibility` is the only visibility value ever saved.
- **Draft room wording:** "queue", "my next pick", "pts". No pick reveal on the viewer's own turn or after their own pick. `AuctionTimer` shows no clock: it holds the sounds, the expiry call and the host's add-time buttons. On phones the view switch is Teams / HQ only, inside the Teams tab.
- **Report page:** no `mons` in its banner; the Submit card is sticky only once a game has data.
- **No matches yet:** use `NoSchedule` (`src/components/league/NoSchedule.tsx`); the schedule import is in `/admin?tab=settings`. The Schedule page folds completed weeks unless every week shown is complete or one week is chosen.

## Development Commands

### Essential Commands
```bash
npm run dev              # Start development server (localhost:3000)
npm run build            # Production build + type checking
npm run lint             # Run ESLint
npm test                 # Run Vitest tests in watch mode
npm run build:formats    # Compile format packs from data/formats/*.json
npm run check            # Local gate, run before every push (see AGENTS.md "Local gate")
```

### Testing
```bash
npm test                                  # Run all tests in watch mode
npm test tests/format-reg-h.test.ts      # Run specific test file
npm test -- --coverage                    # Run with coverage report
```

Multi-player draft e2e (2-8 real players, local Supabase + Clerk dev, never production): [docs/LOCAL_E2E.md](docs/LOCAL_E2E.md). The same file documents three kept checks: `e2e/route-sweep.spec.ts` (every route, two widths, light and dark), `e2e/pool-images.spec.ts` (254 Regulation M-D pool images) and `e2e/makeup-round.spec.ts` (skip and make-up round with 2-3 players). Shared Playwright helpers live in `e2e/helpers.ts`.

## Architecture Overview

### State Management (Zustand)

**Central Store**: [src/stores/draftStore.ts](src/stores/draftStore.ts)
- Single source of truth for all draft state
- Uses `subscribeWithSelector` middleware for fine-grained reactivity
- Memoized selectors with WeakMap caching to prevent unnecessary re-renders

**Key Selectors:**
```typescript
// ✅ Good: Use memoized selectors exported from store
const currentTeam = useDraftStore(selectCurrentTeam)
const userTeam = useDraftStore(selectUserTeam)

// ❌ Bad: Inline selectors cause re-renders
const currentTeam = useDraftStore(state =>
  state.teams.find(t => t.id === state.draft?.currentTurn)
)
```

**Performance Rules:**
- Never mutate state directly - always use store actions
- Use shallow equality checks for derived state
- Subscribe to specific slices, not the entire store
- Export memoized selectors for complex computations

### Real-Time System (Supabase)

**Supabase Client**: [src/lib/supabase.ts](src/lib/supabase.ts)
- Typed client with generated Database types
- WebSocket subscriptions for multiplayer updates
- Graceful degradation when Supabase not configured
- **Private channels:** call `prepareRealtimeAuth()` (src/lib/supabase.ts) before `subscribe()`. It re-arms Realtime on the Clerk token callback (supabase-js's initial `setAuth(token)` pins a token that then expires) and reports `signedIn && !token` so the caller retries instead of joining as anon. `DraftRealtimeManager` and the `auction-live` channel in `useDraftAuction` do this and retry with bounded backoff.
- **Realtime token refresh** (`src/lib/realtime-token-refresh.ts`, started by `prepareRealtimeAuth()`): the `supabase-authenticated` token lives 60 s (Clerk JWT template "Token lifetime"). realtime-js only asks for a token on its 25 s heartbeat, and Clerk returns the cached token until it has about 15 s left, so the heartbeat sent each new token about 6 s later than the last and missed the third: about 150 s into a room Realtime closed every topic on the socket (`draft:`, `chat:`, `auction-live:`, `wishlist_`, `ping:`) with "Token has expired". The timer now calls `realtime.setAuth()` 12 s before `exp` (`REALTIME_REFRESH_LEAD_S`) and every second until Clerk returns a newer token; it stops when no channel is left. Raising the template lifetime in the Clerk dashboard was not tested and is not needed. Keep the rejoin logic in each hook as the fallback (a tab hidden for minutes has its timers throttled). Tests: `tests/realtime-token-refresh.test.ts`, `e2e/realtime-token.spec.ts`.
- **Broadcasts** (`broadcastOnDraftChannel`) only send on the live `draft:<uuid>` channel once it is joined; otherwise they are skipped (never a REST/one-shot send). They are refetch nudges, postgres_changes is the source of truth.
- **Auction live channel** (`useDraftAuction`): as a fallback for a token that still expires (see "Realtime token refresh"), the hook rejoins on `CLOSED`, `CHANNEL_ERROR` and `TIMED_OUT`, and refetches the current auction on every `SUBSCRIBED`, because a nomination does not change `current_turn` and sends no other signal. A rejoin that throws (network down) is retried too, and the browser `online` event refetches the auction and restarts the bounded retries when the channel is not joined. A fetch that started before a live event is discarded (`liveEventSeq`). Tests: `tests/hooks/useDraftAuction.test.ts`.
- **Auction nominator / "on the clock"**: `auctionNominatorTeamId(turn, teams)` (`src/utils/draft.ts`): rotation in draft order, never snake. `draftState.currentTeam` on `/draft/[id]` uses it for auction drafts.
- **Draft chat** uses its own private topic `chat:<draft uuid>` (`useDraftChat` in src/hooks/useDraftChat.ts), never the `draft:` channel: public-draft viewers may join `draft:`, and chat is players + host only. See "Draft chat" below.
- **Realtime refresh** (`useDraftRealtime`): the debounce is leading + trailing, so the first event of a burst refetches at once and the rest coalesce into one trailing refetch. `/draft/[id]` sequences those refetches (`refreshSeqRef`): an older response never overwrites a newer one, and none is applied while a pick is in flight. Host actions refetch through the same `refreshRoom`; never call `getDraftState` + `setDraftState` directly in the room. `DraftService.getDraftState` returns null only for a missing (or hidden) room and throws when the query fails.
- **Pick latency rule:** `makePick()` does no client-side legality or price pre-check and no fixed sleeps. `make_draft_pick` / `resolve_draft_pick_rule` own legality and price; the confirm flash, the pick broadcast and the post-pick refetch must never delay the optimistic update. The RPC call aborts after `PICK_TIMEOUT_MS` (15 s): the room ignores refreshes while a pick is in flight, so a request that never settled froze the picker's view.
- **Timer expiry:** at 0 a client POSTs `/api/draft/[id]/tick` and retries (`TICK_ATTEMPTS` x `TICK_RETRY_MS` in `useDraftTimers`) while the turn is unchanged. A turn is marked handled only when the tick is sent. After the fast attempts it keeps asking every `TICK_SLOW_RETRY_MS` (15 s, about 9 minutes in all), so a server error never leaves the clock at 0:00 until the cron. Auctions retry `resolve_auction` the same way (`useDraftAuction`).
- **Room lookup:** find a room with `.in('room_code', roomCodes(code))` (`src/lib/room-utils.ts`), never `ilike`: it cannot use the index, so `can_view_draft` (068) would run for every draft on each load.
- **Polling fallback:** while the draft channel is not `connected`, `/draft/[id]` refetches state every 5 s, and every 30 s while it is (the live lot every 15 s), because Realtime drops events above the project's rate limit. A failed refetch is tried once more after 1.5 s. `useRoomConnection` (`src/hooks/useRoomConnection.ts`) turns the channel status, the browser's network and `needsSnapshot` into one value: `live`, `connecting` (first connection only), `reconnecting` (a channel that was connected has been down for 1 s, or the room has not refetched since it was offline) or `offline`. Every pill, banner and hint reads it; never show the channel status directly. `ConnectionPill` is the only connection pill: while drafting it replaces the draft-status badge, in other phases it shows only when not live. `ReconnectingBanner` (`src/components/draft/room/`) is one line with Retry now that says whether picks wait (`needsSnapshot`). It replaces `PresenceRow` in a slot of the same fixed height under the clock (`data-connection-slot`, sticky below `--draft-clock-height` while shown), so it never covers the clock and nothing moves when it comes and goes. Every refetch goes through `uniquePicks` (`src/lib/draft-resync.ts`: one row per pick id and Pokemon; two different picks may share a `pick_order`, never drop one for that), so a resync never shows a pick twice; `makePick` sends `p_expected_turn`.
- **Presence:** `PresenceRow` + `presenceRows` (`draft-resync.ts`) show online / away per team from the draft channel's presence. With no live channel only the viewer's own state is known; the others read "status unknown", never "away". Its scrolling list is `relative` because `sr-only` labels otherwise widen the page.
- **Tab title:** `useTurnTitleFlash` shows "(!) Your pick – DraftPokemon" (alternating while the tab is unfocused) and restores the title when the turn ends or the page closes. In the room it must stay declared after the lobby title effect.
- **Auto-pick toast:** `autoPickNotice` (`src/lib/auto-pick-notice.ts`) names the Pokemon and whether it came from the queue or was the best available. Closed or expired notices are remembered in localStorage `draft:auto-pick-closed` (last 500 pick ids) together with this tab's own list, so they stay closed when storage is full; `claimAutoPickNotice` lets one notice through per pick id, plus a sourced one that replaces a neutral one still open through the shared toast id (`autoPickToastId`).
- **Auto-pick privacy:** a queue is private, so nothing the room can read may say that the server made a pick or why: not `drafts.settings`, not a neutral marker (in an untimed draft every automatic pick is a queue pick). draft-tick writes one `private_game_notes` row per signed-in owner of the picking team (key `auto-pick:<draftUuid>:<pickId>`, book `{ reason, source }`, helpers in `src/lib/auto-pick-reason.ts`; failure only logs). For a queue pick only the owner of that queue gets `source`: a co-owner's row holds the reason alone, and there is none when `publicAction` is set (the missing source still hints at a queue). The owner reads their own rows through `GET /api/draft/[id]/auto-picks`; `useOwnAutoPicks` asks a few times after each new pick of the team (`AUTO_PICK_CHECKS_MS`) and announces only recorded picks made since the room opened, never inferred from the local clock; a change of its `connected` input restarts the checks still owed, because a reconnect can bring the same picks array back. `/api/draft/[id]/tick` sends `reason` only to signed-in owners of the picking team, and a `queue` source only to the participant whose queue it was (`TickResult.participantId`; a guest cookie proves nothing). When only the queue can have made the pick (`TickResult.publicAction`: auto-draft, or a timeout under `wishlist_then_skip`), everyone else gets the reply of an idle tick. Tests: `tests/components/draft-resilience.test.tsx`, `tests/draft-tick.test.ts`, `tests/api/draft-tick-route.test.ts`, `tests/api/auto-picks-route.test.ts`.
- **Draft settings writes:** never write a page's copy of `drafts.settings`: it undoes other writers (Tera Captains, team sheets). Browser code uses `changeDraftSettings` (`src/lib/league-rules/settings-write.ts`: reads the saved settings, compare-and-set on `updated_at`, up to 3 attempts, then an error); server routes use `mergeDraftSettings`, except the tera-captains route, whose check depends on the saved settings (`changeDraftSettings`). Pause and resume send no settings: the `drafts_server_turn_clock` trigger owns the clock keys. Tests: `tests/draft-settings-writes.test.ts`, `tests/pass-b-patterns.test.ts`.
- **Paused lot:** `lotPause()` (`src/lib/auction-pause.ts`) is the only rule for whether a live lot's clock stands still: `auctions.paused_at` (067), else the draft status with `settings.turnPausedAt`; the two rows can arrive in either order. Before 067 a pause does not stop the lot on the server, so the clock keeps running. The pinned clock bar follows the same rule, never the draft status alone, and the slow check reads the lot during a pause too. `useDraftAuction` returns `auctionPausedAt`; while it is set there is no sound, urgency ring, expiry call or bid.
- **Copying text:** `copyText(text, what)` (`src/lib/copy-text.tsx`); claim success only when it returns true, otherwise it shows the text to copy by hand.
- **Error toasts:** pass caught errors through `friendlyError(err, fallback)` (src/lib/friendly-error.ts) so database and network text never reaches users.
- **Panels that open away from the button** (Counter, Edit result, a claim form) go in `<Reveal label>` (`src/components/ui/reveal.tsx`): it scrolls into view, takes focus and gives it back. Never use `alert()` / `confirm()`; use a toast or `AlertDialog`.
- **First paint** (`/mock-draft`, `/create-draft`, `/start-league`): the server renders the first form, so the largest paint does not wait for JavaScript (phones: about 8 s before, 2.2 s after). Never put it behind an auth or storage loading state, and do not add a `loading.tsx` there. Saved work is found before paint by the inline `restoringScript` (`src/lib/restoring.ts`, needs the `x-nonce` nonce): `data-restoring` on `<html>` hides the form and shows the loading line until React has read the save. `signedInOnServer()` (`src/lib/server-signed-in.ts`) chooses the first render only, never access. Tests: `tests/components/first-paint.test.tsx`, `tests/app/create-draft-server-render.test.tsx`.
- **Display names:** use `deriveDisplayName()` (src/lib/display-name.ts): Clerk username → first + last → email local-part → `Player`. Never build a name from the user id.
- **Pokemon names in the UI:** render slugs through `formatPokemonName()` (src/utils/pokemon.ts: "mr-mime" → "Mr. Mime", "kommo-o" → "Kommo-o", "basculegion-male" → "Basculegion"), not CSS `capitalize`, which undoes it. Tests: `tests/format-pokemon-name.test.ts`.
- **Leagues link:** "All leagues" (sidebar) and Leagues (phone bar) open `/dashboard?view=leagues`; the dashboard tab is read from `?view=` (`drafts` when absent). Signed out it goes through sign-in and comes back. Home and All leagues share a path, so the sidebar sets which one is `aria-current` from `?view=` (`SidebarLink`'s `active`); `useSearchParams` stays inside `Suspense`, or static pages fail to build. Test: `tests/components/sidebar-leagues-active.test.tsx`.
- **Headings:** `LeagueNav` renders the page's only h1 (league name plus a hidden page name from `PAGE_TITLE`); pages under it start at h2 and every error state has its own h1. Coloured text uses shade 700 in the light theme (800 on team tints) with a `dark:` 400 variant. `e2e/a11y.gate.ts` checks h1, heading order, axe, room states and failed reads, with no exceptions; fix the page, never add one.
- **Failed league reads:** `getLeague`, `getLeagueSettings` and `getCommissionerId` report "missing" only for a league that is not there. A failed read throws, and the page shows an error with a retry, never a redirect.
- **League page alignment:** the title in `LeagueNav` starts on the same left edge as the page's cards (both 1216 px wide, `px-4 sm:px-6`). Keep icon buttons in the group on the right, and never add horizontal padding inside `.page-*` wrappers.
- **Sticky bars are opaque:** the header, the league tabs and the phone bottom bars use `bg-background` or `bg-card` without an opacity, so rows never show through (`tests/pass-b-patterns.test.ts`). `LeagueNav` ends in a 16 px fade from `md`. The fade starts below the bar's 1px bottom border (`md:after:top-[calc(100%+1px)]`, never `top-full`): painted over the border it hid the bar's edge, and half-faded rows read as showing through the tabs. `e2e/smoke.gate.ts` checks the bar's pixels on League Trades at 1280 while scrolling (league data from `e2e/league-fixture.ts`, no database or login).
- **League nav:** `LeagueNav` has five tabs: Home, Matches (`/schedule`), Teams (`/teams`), My team, Moves (`/trades`, badge = `countTradeOffers`). Pass `myTeamId`; without it My team is hidden, and Moves too unless the viewer is the commissioner. Trades off hides Moves. A second row lists the pages of a tab (Matches: Schedule, Prep, Results; Moves: Trades, Free agency); a new league page needs an entry in `SECTION_OF`. On every page that has the nav, Stats and Power Rankings are pills in the league header (`HEADER_LINKS`), so each page links to them once, for every viewer, results or not; `/stats` and `/rankings` belong to no tab and mark their own pill. Never repeat them in a row, make them top-level tabs or move them into the gear menu. Commissioner tools only are in the gear menu: league settings (the modal on the home page, `?settings=1` from other pages), `/admin` and its tabs (`?tab=trades|announcements|settings`) and `#playoffs`. It looks up the commissioner itself when `isCommissioner` is not passed. Match pages have a back link instead of the tabs. Tests: `tests/components/league-mobile-nav.test.tsx`.
- **League Home** (`/league/[id]`): from `lg` a compact table ("Table now", `data-compact-standings`) sits under the Week card; "Full table" goes to `#standings`. "My open matches" says the carry-over rule once (`CARRY_OVER_NOTE`; pass `carryNote={false}` to `FixtureClock` in lists) and its match links are ink, not the primary colour.
- **League Teams page** (`/league/[id]/teams`): every team with its full roster in tall panels, never collapsed. Sort by standings, draft order or points spent (no points order when a pick has a tier); "Find a Pokémon" matches the slug and the shown name, keeps the teams that have it and fades the rest of their roster. Tests: `tests/components/league-teams-page.test.tsx`.
- **My team** (`/league/[id]/team/[teamId]`): the roster is one `SlantedRoster` for every viewer. Only the owner's panels show an item (the Build for the next open match, else a pasted set) and a "Private note" mark (a Matchup doc note for that match or a Team HQ note; the text stays in Prep). They are read from the private prep keys through `usePrepState` / `useRosterNotes`, never from the database. "Build my team" and one "Import / copy Pokepaste" dialog are the only build and paste controls on the page. Tests: `tests/components/my-team-page.test.tsx`.

**Writes go through RPCs, never table writes.** Clients have no INSERT/UPDATE grant on `picks` and no INSERT on `teams` or `pokemon_tiers`. Make a pick with `makePick()` in [src/lib/draft-picks-service.ts](src/lib/draft-picks-service.ts), which calls the `make_draft_pick` RPC (see "Server-authoritative draft engine" below and "Optimistic Updates Pattern").

### Draft Flow Architecture

**Draft Lifecycle:**
1. **Setup** (`status: 'setup'`) - Host creates draft, participants join teams
2. **Active** (`status: 'active'`) - Draft in progress, picks being made
3. **Completed** (`status: 'completed'`) - All picks made, view results

**Snake Draft:**
- Turn order calculated by `generateSnakeDraftOrder()` in [src/utils/draft.ts](src/utils/draft.ts)
- Alternating round direction (1→2→3→4, then 4→3→2→1)
- Current turn tracked in `draft.currentTurn` (1-indexed)
- Current team determined by `selectCurrentTeam` selector (derived, not stored)

**Auction Draft:**
- Auction service: [src/lib/auction-service.ts](src/lib/auction-service.ts)
- Real-time bidding with countdown timers
- Bid history tracked separately in `bid_history` table
- Automatic winner determination on timer expiry

### Format Rules System

**Format Packs** (`data/formats/*.json`):
- JSON definitions of competitive formats (VGC Reg H, Smogon tiers, custom)
- Built into optimized runtime artifacts via `npm run build:formats`
- Script: [scripts/build-format.ts](scripts/build-format.ts) fetches from PokeAPI and compiles legal Pokémon lists with costs

**Format Rules Engine** ([src/domain/rules/format-rules-engine.ts](src/domain/rules/format-rules-engine.ts)):
- Validates Pokémon legality against format rules
- Checks: legendary/mythical/paradox bans, regional dex, stat totals
- Cost calculation based on BST (Base Stat Total) or tier system

**Default format: Pokémon Champions Regulation M-D** (`DEFAULT_FORMAT = 'vgc-reg-md'` in [src/lib/formats.ts](src/lib/formats.ts); Champions allowlists in [src/data/champions-regulations.ts](src/data/champions-regulations.ts); M-D = M-C + 23 species, 254 total, no restricted clause). M-C (still selectable), M-B, M-A, VGC A-I, Smogon tiers and custom CSV pricing are also supported. `costConfig.costOverrides` are keyed by slug (`regigigas`) and `getCost` checks the dex id, then the name through `overrideKey()` / `overrideLookup()` (`src/domain/rules/format-rules-engine.ts`: accents, apostrophes, spaces and hyphens stripped, ♀/♂ and `-Female`/`-Male` folded to `f`/`m`, and a `-Male` name falls back to the base species), so `farfetchd`, `Farfetch'd`, `indeedee-f`, `Indeedee-Female` and `Nidoran♂` all match (until 2026-12-27 it checked the id only, so every slug override was ignored). M-D overrides price Regigigas (Slow Start) at 10 and a few slow high-BST walls below their BST tier; tests in `tests/format-cost-overrides.test.ts`.

**Hidden formats**: `HIDDEN_FORMAT_IDS` in `src/lib/formats.ts` holds formats whose prices are flat (almost every Pokemon costs the same): `vgc-reg-h`, `gen9-ou`, `gen6-ou`, `gen6-ru`. They stay in `POKEMON_FORMATS`, because existing drafts and leagues use them, but every place that offers a format to a new draft or lists one in public (create-draft, create-tournament, the `/start-league` wizard, mock draft, `/formats`, sitemap) uses `OFFERED_FORMATS` / `isFormatOffered(id)`. A direct `/formats/[id]` link to a hidden one shows an "unavailable" notice with `noindex`. Do not change a listed format's prices or pool in place: the draft room, and any draft from before prices were saved, read today's format, not the `pokemon_tiers` rows the draft saved, so a change reaches running drafts (free agent claims and the spectator pool use the saved rows). `tests/existing-drafts-unchanged.test.ts` holds a fingerprint of every format's pool and prices, server and browser; a failure there means existing drafts would change.

**Custom CSV pools** ([src/lib/csv-parser.ts](src/lib/csv-parser.ts), UI in `src/components/draft/CSVUpload.tsx`): the parser auto-detects `,` `;` or tab from the header row, honours Excel's `sep=` line, decodes UTF-8/UTF-16/Windows-1252 bytes, and matches headers case- and accent-insensitively. Saved keys come from `normalizePokemonName()` (accents stripped, `[a-z0-9]` only, so the SQL normaliser in `make_draft_pick` matches them). Use that one function everywhere names are matched; legacy keys from the old normaliser are mapped in its `LEGACY_KEYS`. After parsing, the upload checks names against the dex index (`loadPokemonNameIndex()` in pokemon-api.ts) and warns with row numbers about names that will be dropped. Tiered sheets can use price headers instead of "S Tier (60)": "£2,000", "$1,500", "2,000 pts", "1500 points" (cost = the number; currency sheets priced in hundreds are divided by 100).

**Google Sheets import** (pure logic in `src/lib/sheets-import/`, UI `src/components/sheets-import/SheetsImporter.tsx`; tests `tests/sheets-import.test.ts`, `tests/sheets-proxy.test.ts`, `tests/sheets-import-rosters.test.ts`, `tests/sheets-importer-ui.test.tsx`). Sources: a public Sheets link (through `/api/sheets`), pasted cells (TSV) or a .csv/.tsv/.txt file; rows come from `parseCSVRows` in csv-parser (one parser). `detectLayout(rows, 'pool' | 'rosters')` (`layout.ts`) returns a `SheetLayout`: `pool-board` ("30 Points" headers, unpivoted; a Banned list column and a Tera Banned list column; names may sit in a checkbox column's neighbour), `pool-rows` (Pokémon + points or tier, Banned / Tera Banned flag columns), `rosters-grid` (repeated "Pts. / Pokémon" pairs, coach names in the row above) or `rosters-rows` (coach + Pokémon, coach filled down). A column override is just an edited `SheetLayout` (`layoutFor(rows, kind, headerLine)`). `buildPoolPreview` / `buildRosterPreview` (`preview.ts`) resolve names with `resolvePokemonName` (forms, Megas, aliases, "(Tera)" notes stripped), suggest typo fixes by edit distance (`suggestPokemon`: "Garchmop" -> Garchomp), and flag per sheet row: unknown, no points, duplicate, on two rosters, banned and budget overrun. Fixes are `cell -> name` (`''` = skip) and Apply stays disabled until every unknown row is fixed or skipped. Pool: `poolFromPreview` gives the CSV upload's shape (`pricing` keyed by `canonicalPokemonKey`, `stats`, `tiers`, `banned`); it is the "Board + preview" tab in `CSVUpload`, so create-draft is unchanged downstream (Tera Banned is shown but not stored yet). Rosters: league admin > Settings renders `<SheetsImporter purpose="rosters" draftId>`; `GET /api/draft/[id]/import-rosters` lists teams + budget, `POST { dryRun, rosters }` (host or commissioner, completed drafts only, zod-validated, service role) runs `planRosterImport` (`roster-plan.ts`): inserts only missing picks (`round` 0, next `pick_order`, cost from the sheet else `pokemon_tiers`), reports a Pokémon on another team as a conflict and never moves or deletes picks, and sets each requested team's `budget_remaining` to `budget_per_team - sum(cost)`. The UI shows the dry-run plan before Apply; a second Apply plans nothing. `/api/sheets` (`sheet-url.ts`): https + host exactly `docs.google.com` + `/spreadsheets/d/<id>` (or `/d/e/<id>` published links), gid from query or hash, `redirect: 'manual'` with at most 3 hops to `docs.google.com` / `*.googleusercontent.com`, 10 s and 2 MB caps (streamed), and a sign-in redirect or HTML body answers 403 "This sheet is private. In Google Sheets choose Share → Anyone with the link can view, then try again."

**Megas and alternate forms** are separate draftable entries. Species live in `public/data/pokemon_index_<hash>.json` (id = National Dex number); forms and Megas in `public/data/pokemon_forms_<hash>.json` (manifest key `pokemonFormsHash`, id = PokeAPI id > 10000). `src/lib/pokemon-aliases.ts` resolves typed names ("Mega Charizard Y", "Hisuian Zoroark", "Rotom-Wash", aliases) to one entry; use `pokemonEntryId(entry)` for the draft id, never `entry.nationalDex`. `loadPokemonNameIndex()` (species + forms) backs the CSV check and create-draft feasibility, `loadPokemonFormsById()` is merged into `usePokemonIndexById`, and the server side (`src/lib/server-format-pool.ts`, `src/lib/custom-pool-keys.ts`) reads the same forms file for custom pools and draft-tick auto-pick.

**Pokemon images**: every `<img>` gets its URL from `getPokemonImageChain(id, name)` / `getPokemonAnimatedUrl` (src/utils/pokemon.ts) and falls back with `advancePokemonImage` in `onError` (or `PokemonSprite` / `usePokemonImage`). Never hand-roll a one-step fallback. `chain[0]` must exist: `SHOWDOWN_SPRITE_NAMES` maps PokeAPI default-form names ("mimikyu-disguised") to the Showdown sprite id, and `NO_GIF_IDS` lists ids with no gif anywhere (they start at official artwork). `usePokemonImage` resets during render, never in an effect: a cached sprite fires `load` before effects run, and a reset after it left the sprite invisible (`tests/hooks-use-pokemon-image-cached.test.tsx`). `tests/format-pools-complete.test.ts` checks pool, prices and sprite address shape for every format in `POKEMON_FORMATS`, without the network. `node node_modules/tsx/dist/cli.mjs scripts/check-sprites.ts` checks all 1,262 species and forms against the live sprite hosts; run it after the dex files or a regulation change.

**Matchup Prep follows the format** (`docs/adr/0003-format-aware-prep.md`): `getPrepRules(formatId)` (`src/lib/prep/format-rules.ts`) is the only place that turns a format into level, stat system (SP or EV caps), calc generation, movepool source, Tera, Megas, doubles and hint text. Both prep pages pass `formatId` to `PrepWorkspace`, which shares the rules through `PrepRulesContext` (`usePrepRules()`); pure functions take `rules` as an argument. Never test a format id or write "Stat Points", "Level 50" or "66" in a prep component. Champions (`vgc-reg-m*`): level 50, SP 32 / 66, no Tera, Megas, doubles. VGC, Budget Balanced, Unrestricted: level 50, EVs, Tera, no Megas, doubles. Gen 9 OU: level 100, EVs, Tera, singles. Gen 6 OU / RU: Gen 6 calc and movepools, level 100, EVs, Megas, singles. Missing id = `DEFAULT_FORMAT`; unknown id (`custom` CSV pools) = Champions rules labelled as custom. The league page reads the format from the league's draft (`settings.formatId`, then `ruleset`) and keeps it in the offline snapshot; a read error never falls back to other rules, but a draft row the viewer may not see gives the default format. Tests: `tests/prep-formats.test.ts`, `tests/components/prep-formats.test.tsx`.

**Matchup Prep data** (`public/data/prep_<hash>.json`, one file per source; manifest `prepData: { champions, gen9, gen6 }`, with `prepDataHash` = the Champions file): `usePrepData(enabled, source)` loads only the one it needs. Keep the `prep_<hash>.json` name: the service worker caches that pattern. Gen 9 covers every species and form (one missing from Gen 9 uses its newest generation, recorded in `from`); Gen 6 covers species up to 721 and their Megas, with `species` holding the stats and abilities that differ from the catalogue. The Champions file holds movepools and a move table for every species and form in the Champions pools, keyed by catalogue name (`charizard-mega-y`). Built by `npm run build:prep-data` (`scripts/build-prep-data.ts`, pure logic in `scripts/lib/prep-data.ts`; on Windows paths containing `&` run `node node_modules/tsx/dist/cli.mjs scripts/build-prep-data.ts`). Movepools come from Showdown's Champions mod (`data/mods/champions/learnsets.ts`, read as text, never evaluated); an empty entry there means the base species' movepool; Megas use their base species. Forms the mod lacks fall back to Showdown's main learnsets (newest gen, recorded in `from`). Move power changes come from the mod's `moves.ts`, descriptions from `data/text/moves.ts`. Category stays Physical / Special / Status (folding Special into Status broke every special calc in the offline prep tool). `loadPrepData()` (pokemon-api.ts) loads the Champions file, types in `src/lib/prep/types.ts`, tests in `tests/prep-data.test.ts`. Rebuild after a Champions regulation adds species.

**Matchup Prep logic** (`src/lib/prep/`, pure, tests in `tests/prep-logic.test.ts` which also holds the spec tests): `format-rules.ts` (above), `stats.ts` (`computeStat`, `spreadError`, `toEvs`, `convertInvestment`, `spToEv` / `evToSp`), `speed-tiers.ts` (both teams, benchmarks, weather-speed and Commander rows; field toggles Show all benchmarks / Trick Room / Booster Energy and per-side Tailwind / +1 / +2 (exclusive) / Paralysis, all stored as booleans; `battleSpeed` rounds like Showdown: stages floored, then Scarf / Tailwind / Booster / weather chained in 4096ths and rounded half down once, Gen 7+ paralysis floored x0.5 after, Gen 6 a chained x0.25; Booster Energy (toggle, or a set or read holding it) boosts x1.5 only when Speed beats every other stat, other stats of benchmarks and reads taken as uninvested; `SpeedOverrides` = my private read on an opposing Pokemon (Speed SP/EVs, +/- nature, item) that replaces its benchmark rows, cleaned by `readSpeedOverrides`; tests `tests/prep-speed-tiers.test.ts`), `type-matchups.ts` (18-type chart with ability immunities; an ability that is one of several options comes back as `maybe`, shown as `*`, and is left out of the weak / resist counts), `flags.ts` (fixed `FLAG_CATEGORIES`, which Team HQ role cards also read, so each needs role copy in `team-analysis/roles.ts`; `PREP_FLAG_CATEGORIES` adds Intimidate (ability), Entry hazards and Hazard removal for the Pokémon & moves tab and the utility matrix; `whoLearns`, `flagMatrix` (`from` picks the list), `resolveMoves`), `utility-matrix.ts` (`UTILITY_ROLES` registry, `utilityRoles(rules)`: doubles lists VGC utility first, singles lists hazards first and drops Redirection and Wide Guard; a Pokemon with a set that has moves counts only that set; tests `tests/prep-utility-matrix.test.ts`), `exports.ts` (`calcHandoffText`: my sets plus their species, level, my speed read and the scouted sets put in prep only, never their `set`; `teamSheetRows`; tests `tests/prep-exports.test.ts`), `field.ts` (`autoWeather`: the slower setter wins, Hail in Gen 6; `commanderBoosts`). Damage goes through `damageRange` in `src/lib/matchup-calc.ts`, the app's only damage calc (`gen`, `level`, `evs` and `teraType` come from the rules): do not add a second one.

**Matchup Prep page** (`/league/[id]/prep`, `src/app/league/[id]/prep/page.tsx`; tabs in `src/components/league/prep/`, render test `tests/components/prep-tabs.test.tsx`): pick your team and an opponent (URL `?team=&opponent=`, then the saved choice, then your team and its next unfinished match). Tabs: Matchup doc, Build (team builder), Pokémon & moves (who learns, flag matrix, movepools; a move chip opens it in the calc), Type weaknesses (theirs first), Speed tiers (toggles, ladder and "Their spreads and items" reads, `SpeedPanel`), Damage calc (a "Calc handoff" card first: "Copy both teams for Showdown calc", "Copy my team", "Copy their team", "Open Showdown calc" / "Open VGC Multi Calc" links, Showdown EVs or Stat Points in Champions; then the SP grid with live stats, quick sheet). Speed reads live in `<storeKey>:speed-overrides:<myTeam>:<opponent>` and the scouting book in `<storeKey>:scouting:<myTeam>:<opponent>`; `/api/user/prep` must list a key kind (regex and `values` schema) for it to sync across devices. Signing out does not clear `prep:*` from the browser, on purpose: it can hold edits that never reached the server. Keys carry the account id and `/api/user/prep` answers 403 for another account, so no other account loads them through the app (`tests/components/prep-account-switch.test.tsx`); someone with the device can still read browser storage. Pasted sets, choices, toggles and calc state live in localStorage under `prep:<leagueId>:<userId>:…` (`useStoredState`), never in the database, because team sheets in `drafts.settings` are league-readable (`docs/adr/0002-matchup-prep-sets-in-localstorage.md`). Unmatched roster entries, missing movepools, unknown pasted moves and illegal spreads show in a "Check these" box. Entry points: the Prep tab in `LeagueNav` (members and commissioner) and "Prep this matchup" on the matchup page. Offline after one visit: next-pwa caches the hashed `prep_` / `pokemon_index_` / `pokemon_forms_` files cache-first (`prep-data`) and the manifest plus `/league/<id>/prep` network-first with a 3 s timeout (`prep-pages`), both ahead of the same-origin catch-all in `next.config.ts`. Supabase rows are never cached by the service worker, so the page keeps the last league, schedule, user id and rosters it loaded in localStorage (`prep:<leagueId>:snapshot`, `prep:<leagueId>:picks:<team>:<opponent>`) and uses them when the network fails. A league that does not load online shows "League not found" (no redirect). Smoke tests: "Smoke: Matchup Prep" in `e2e/smoke.spec.ts`. The league team page (`/league/[id]/team/[teamId]`) saves its owner-only Pokepaste import under `ownerSetsKey(leagueId, teamId, userId)` = `prep:<league>:<user>:sets:<team>`, the key prep reads pasted sets from, so it survives a reload and seeds Build; anyone else gets no key (tests `tests/components/team-page-paste.test.tsx`).
- **Build tab** (team builder, second tab; `src/components/prep/build/PrepBuildTab.tsx`, pure logic `src/lib/prep/team-builder.ts`, tests `tests/team-builder.test.ts` and `tests/components/prep-build-tab.test.tsx`): choose up to 6 of my drafted Pokemon (a 7th is refused) and star up to 4 as the likely bring; each chosen one gets an item (free text with a datalist of @smogon/calc items), ability (its own abilities), nature, Stat Points or EVs by format (`validateSet` / `spreadError`), Tera Type where allowed, and up to 4 moves from its movepool. State is `{v:2, statSystem, chosen, bring4, sets, rental?}` (`rental` = the private Switch Rental Team code, `parseRentalCode`: letters and digits, 6 to 20 once spaces and dashes go), each set's spread in `invest` (v1 kept Stat Points in `sp`; it still loads and is converted under an EV format; a converted spread, here and in the calc state, keeps the one it came from in `original`, `readSpread` always converts from that, and code that edits `invest` must clear `original`), keyed by pick id in localStorage `<storeKey>:build:<myTeam>:<opponent>`, read through `readBuild(raw, rules)` (corrupt data = empty; each stat clamped to a whole number up to the cap, moves unique and at most 4, nature must be in `NATURE_NAMES`) and `reconcileBuild` (ids no longer on my roster dropped; the cleaned state is saved on the next edit only); never in the database. Import paste in EV formats: the EVs: line as it is, IVs read as 31 with a note. In Champions: an EVs: line with every value 0-32 and total 66 or less is Stat Points, otherwise Showdown EVs (`evToSp`: SP = min(32, floor((EV + 4) / 8))); a spread over 66 SP is imported but flagged by `validateSet` and never fed to Calc / Speed (`usableSet`); species not on my roster and a 7th are listed as skipped. Export: the format's level (no Level line at 100), real EVs (`spToEv`: 0 -> 0, 32 -> 252, else SP x 8 - 4, lossless), a Tera Type line only with Tera, species as `Charizard-Mega-Y` so it re-imports. Under the total is never an error; a move missing from our movepool data is a soft warning (`setWarnings`, "to check"), because the Champions data can be incomplete (Incineroar has no Knock Off in it). A chosen Build set becomes that Pokemon's `PrepMon.set` with `fromBuild` in `PrepWorkspace` (Build > pasted "Import sets" > defaults), so Calc defaults (spread, nature, ability, its moves first) and Speed tiers (Spe, nature, Choice Scarf x1.5) use it and show "From your Build". The calc still applies no items. The tab opens with the "My team (Showdown)" card and ends with a "Switch team" card (`build/SwitchTeamPanel.tsx`): the "Rental Team code" box ("Save code" / "Clear") and a collapsed "Printable team sheet" (species, item, ability, Tera only with Tera, four moves, level, blank player name and ID) whose "Print team sheet" button prints only the sheet (portal plus print stylesheet; not the official Play! Pokémon PDF). Tests `tests/components/prep-handoff.test.tsx`.
- **Threat matrix** (Matchup doc section "Matrix"; `src/components/prep/doc/ThreatMatrix.tsx`, pure logic `src/lib/prep/threat-matrix.ts`, hook `useThreatBook`, tests `tests/threat-matrix.test.ts`, `tests/components/threat-matrix.test.tsx`): my Build (or full roster) against each of theirs. `autoThreat` seeds Favoured / Even / Risky / Threat from super-effective hits and Speed (scoring in the file header; a hint, not a prediction). First tap opens the pair, further taps cycle Auto, Favoured, Even, Risky, No answer. Ratings, a 140-character note and pinned calcs live in the private prep key `<storeKey>:threats:<myTeam>:<opponent>` (`readThreatBook` on the client, `threat-schema.ts` in `/api/user/prep`; limits in `THREAT_LIMITS`). "Pin to matchup" under the calc result stores the exact line (`pinLine`: `Garchomp Earthquake vs Aegislash: 51.5%–62.3% (Guaranteed 2HKO)`); it also shows on that Pokemon's Build card (`PinnedCalcs`, collapsed above two). A pin is a snapshot: later spread changes do not rewrite it.
- **Trainer info** (`src/lib/prep/trainer-info.ts`, `build/TrainerForm.tsx`, tests `tests/trainer-info.test.ts`): player name, Switch profile, player ID and battle team name, one private record per account (`prep:account:<user>:trainer`, not per league), used by every printable team sheet; an empty field prints as a blank line.
- One-line user text (pins, notes, trainer fields, share cards) goes through `oneLine()` (`src/lib/one-line.ts`).
- **"My team (Showdown)" card** (`src/components/prep/MyTeamCard.tsx`, tests `tests/components/my-team-card.test.tsx`): on the Matchup doc under the overview, on Build and above Game notes (CTS and OTS). Lists the whole drafted roster, a set where one exists and the species alone otherwise ("Species only, needs a set in Build: ..."), so 10 drafted with 3 sets gives 10; with a chosen Build team it defaults to "Build team (N)" with "Full roster (N)" beside it. Copy stays visible on phones; the paste sits in a "Show paste" disclosure (closed below md). An edit holds until "Reset to my Build", or until the account, team or opponent changes: `PrepWorkspace` keys its `<Tabs>` by `matchup` (`[storeKey, team, opponent]`), so no unsaved text in any tab reaches the next account. Do not remove that key. League-rule flags show above it and never empty the text. It reads only my side.
- **Game notes "My team" paste** (`src/components/prep/OwnTeamPaste.tsx`, tests `tests/components/own-team-paste.test.tsx`): the Showdown box autofills from `ownTeamText(mine, rules, chosen)`: the chosen Build team, else the whole drafted roster with species-only lines where there is no set (Build Stat Points written as `SPs:`; import still takes at most 6). It reads only my side, so Closed / CTS never shows the opponent's sets. Once the player types or pastes, their text wins over autofill until a clean import. Game slots follow `rules.doubles` (`SLOT_LAYOUT` in `GameSide.tsx`): doubles = Lead 1-2 and Backup 1-2 (4 KOs a side), singles = Lead then 2nd to 6th (6 KOs). Both store the same `{ role, position }` entries, so notes saved before singles support load in either (tests `tests/components/game-side-singles.test.tsx`).
- **Matchup doc** (first prep tab, default unless `?tab=moves|types|speed|calc`; `src/components/prep/doc/`, render test `tests/components/matchup-doc.test.tsx`): one page of my team vs the opponent: a summary card (Avg Speed / Avg BST / type holes per side, `docTeamSummary`), then a sticky section nav (opaque, 44 px tall, active chip tracked on scroll; `top` = `APP_HEADER_PX` (56 px), or the measured height of `LeagueNav` (`data-league-nav`, sticky top-0) when the page has one, via `useDocNavTop`; sections get `scrollMarginTop` = that top + nav + 8) over rosters (compact `MonCard` tiles, tap for the six `StatBar`s; cost from `PrepPick.cost`), both `TeamChart`s plus a "They are weak to" line, one speed ladder (`SpeedPanel` from `PrepSpeedTab`, also used by the Speed tiers tab: toggles in Field / You / Them groups that scroll sideways on phones, 12 rows on phones, 20 from md, then "Show all N", and my reads; Pokemon and benchmark names wrap, never truncate), "Utility: you vs them" (`UtilityMatrix`, nav chip "Utility": one row per role, my learners against theirs, sticky role column, sideways scroll on phones), their moves grouped by `MATCHUP_MOVE_GROUPS` with "you hit it" / "it threatens" lines, threats at a glance, "Scouting" (league prep only: `PrepWorkspace` takes `leagueId` and the doc mounts `OpponentScouting`), and private notes. The "My team (Showdown)" card sits between the summary and the nav. Pure logic in `src/lib/prep/matchup-doc.ts` (`groupMoves`, `superEffectiveHitters`, `threats`, `threatMap`; one entry per Pokemon, STAB first then base power; a learned move counts from 70 BP (`MIN_HIT_BP`), a STAB type always; a pasted set's damaging moves replace STAB + learnset; "Biggest worries" counts STAB threats only, 3+ of theirs, at most 4; shown as `HitChips`; tests `tests/matchup-doc.test.ts`). Below md the team rosters, your type chart, every move card (one-line `moveCardSummary`: non-empty groups + hit counts), both threat lists and the per-Pokemon notes start collapsed (`CollapsibleBlock defaultOpenDesktop`); md and up they start open. It renders before movepools load and after they fail (STAB only). Notes live in localStorage under `<storeKey>:doc-notes:<myTeam>:<opponent>` (`useMatchupNotes`), in memory when there is no store key.

**VGC 2024 Regulation H** (legacy, still tested)
- Bans ALL legendaries, mythicals, and paradox Pokémon — including Ogerpon, Loyal Three, Treasures of Ruin, Terapagos
- Paldea/Kitakami/Blueberry dex only
- Defined in [src/lib/formats.ts](src/lib/formats.ts) and [data/formats/reg_h.json](data/formats/reg_h.json)

### Database Schema (Supabase)

**Core Tables:**
- `drafts` - Draft metadata, settings, current turn/round
- `teams` - Team info, budget, draft order
- `picks` - Individual Pokémon selections
- `participants` - Users in draft, guest support
- `pokemon_tiers` - Per-draft Pokémon costs/legality
- `auctions` - Active/completed auctions
- `bid_history` - Auction bid log
- `wishlist_items` - Auto-pick wishlist system
- `spectator_events` - Spectator activity tracking
- `user_profiles` - User display names and preferences
- `chat_messages` - Draft chat (players + host only, see "Draft chat")

**Database Types**: All tables typed in [src/lib/supabase.ts](src/lib/supabase.ts) as `Database['public']['Tables']`

**Row Level Security (RLS)**: policies and RPCs live only in [supabase/migrations/](supabase/migrations/). How to add and apply one: [docs/MIGRATIONS.md](docs/MIGRATIONS.md)

### Component Architecture

**Page Routes** (~40 total — this list is representative, not exhaustive):
- `/` - Landing page (see "Home, demo league and the Start a league wizard")
- `/start-league` - 3-step league wizard; `/demo/pallet-town/[[...section]]` - read-only demo league (both public)
- `/create-draft`, `/join-draft` - Full draft setup / join by room code
- `/vgc-draft` - No-login 1v1 VGC Picks & Bans (practice vs bot or a `?room=CODE` room; see "1v1 Picks & Bans")
- `/draft/[id]`, `/draft/[id]/results` - Main draft interface + draft recap (the room opens it when the draft ends)
- `/spectate/[id]`, `/spectate/[id]/broadcast` - Spectator view + OBS broadcast mode
- `/dashboard`, `/my-drafts`, `/history`, `/watch-drafts`, `/profile`, `/settings` - User area (Clerk-protected where personal)
- **League system**: `/league/[id]` plus `/admin`, `/free-agents`, `/rankings`, `/schedule`, `/stats`, `/teams`, `/trades`, `/weekly-results`, `/matchup/[matchId]` (and `/score`), `/team/[teamId]`
- **Tournaments**: `/create-tournament`, `/join-tournament`, `/tournament/[id]`, `/match/[id]`, `/lobby`
- **Auth (Clerk)**: `/sign-in`, `/sign-up` (the `/auth/*` paths are legacy redirect shims)

**Key API routes:** `/api/draft/create`, `/api/draft/[id]/tick` (server-authoritative turn-timeout), `/api/cron/draft-tick` (Vercel Cron backstop), `/api/guest/session`, `/api/health` + `/api/health/bridge` (JWT-bridge probe), `/api/ai/analyze-team`, `/api/user/{export,delete}`, `/api/replay/parse` (Showdown replay fetch), `/api/discord/notify` and `/api/draft/[id]/discord` (see "Match reports" and "Discord webhooks"), `/api/pb/rooms/*` (guest 1v1 rooms, see "1v1 Picks & Bans").

**Component Organization:**
- [src/components/ui/](src/components/ui/) - Shadcn/ui components (dialogs, buttons, etc.)
- [src/components/draft/](src/components/draft/) - Draft-specific (turn indicator, timer, pick modal)
- [src/components/pokemon/](src/components/pokemon/) - Pokémon display (cards, search, filters)
- [src/components/team/](src/components/team/) - Team management (roster, budget tracker)
- [src/components/spectator/](src/components/spectator/) - Spectator mode components

**Performance-Critical Components:**
- `VirtualizedPokemonGrid` - Uses @tanstack/react-virtual for 1000+ Pokémon
- `PokemonCard` - Lazy loads images with fallback sprites. Fixed outer heights (`CARD_HEIGHTS` 200 / 260 / 340 px, which `VirtualizedPokemonGrid` relies on without measuring). The footer is a fixed two-line name block (`leading-snug`, `h-[2.75em]`; Sora needs more than `leading-tight`) plus a fixed two-row chip area, so names align across a row; the drafted owner pill sits on the sprite area's bottom edge. Extra footer space comes out of the sprite area
- `WishlistManager` - Drag-and-drop with optimistic updates

### Key Services

**Pokémon Data** ([src/lib/pokemon-api.ts](src/lib/pokemon-api.ts)):
- Fetches from PokeAPI with aggressive caching
- Enhanced cache: [src/hooks/useEnhancedPokemonCache.ts](src/hooks/useEnhancedPokemonCache.ts)
- Image handling: [src/hooks/usePokemonImage.ts](src/hooks/usePokemonImage.ts) with fallback sprites
- Cache manager: [src/lib/pokemon-cache.ts](src/lib/pokemon-cache.ts) with LRU eviction

**Draft Service** ([src/lib/draft-service.ts](src/lib/draft-service.ts)):
- `DraftService.createDraft()` - Initialize new draft with RLS policies
- `DraftService.joinDraft()` - Join as participant or spectator
- Room code generation: 6-char uppercase (via [src/lib/room-utils.ts](src/lib/room-utils.ts))

**Wishlist System** ([src/lib/wishlist-service.ts](src/lib/wishlist-service.ts)):
- Priority-based auto-pick queue
- Auto-pick from the wishlist runs server-side in `src/lib/draft-tick.ts` (see below)
- `useWishlistSync` - Real-time sync across participants

**Auth & Session Management** (Clerk + guest cookie):
- **Signed-in users**: Clerk (`@clerk/nextjs`). `src/middleware.ts` (clerkMiddleware) protects `/dashboard`, `/settings`, `/profile`, `/admin`, `/my-drafts` and the auth-required API routes. `AuthContext` maps the Clerk user into a Supabase-User-shaped object for legacy consumers.
- **Clerk → Supabase bridge**: the browser/server Supabase clients forward Clerk's normal session token to Supabase's native Clerk third-party provider; RLS reads identity via `public.clerk_user_id()`. Verify it live with `GET /api/health/bridge` (returns `{bridge:'up'}`).
- **Guests**: authoritative id is an **httpOnly cookie** (`guest-{crypto.randomUUID()}`) from `/api/guest/session`. `src/lib/user-session.ts` localStorage now holds only non-sensitive display data, not the source-of-truth id.

### Server-authoritative draft engine

Do NOT drive picks/auctions/turn-timeouts purely client-side. The engine is server-authoritative:
- **Interactive pick**: `make_draft_pick` RPC — requires `clerk_user_id() = p_user_id`, enforces global `UNIQUE (draft_id, pokemon_id)`. Not granted to `anon`.
- **Auction resolution**: `resolve_auction` RPC — idempotent + expiry-guarded, safe for every client to call at timer=0.
- **Absent-user progression** (auto-pick from wishlist / turn skip): the `system_make_pick` / `system_advance_turn` RPCs, **service-role only**, invoked by `src/lib/draft-tick.ts` via `POST /api/draft/[id]/tick` (client-triggered) and `GET /api/cron/draft-tick` (Vercel Cron backstop, every five minutes, guarded by `CRON_SECRET`).
- **Tick replies never reveal a private queue**: `POST /api/draft/[id]/tick` names the `queue` source only to the signed-in participant whose queue it was (`TickResult.participantId`, not a co-owner of the team). For anyone else, a pick that only a queue can explain (auto-draft before time is up, or `wishlist_then_skip`) answers exactly like a tick that made no pick (`publicAction` in `TickResult`). `DraftService` reads participants through `PARTICIPANT_COLUMNS`, which leaves out `auto_draft`: that flag plus an early pick points at a queue. Migration 069 moves it to `auto_draft_opt_ins`, readable only by its owner; `participants.auto_draft` is then always false. Tests: `tests/api/draft-tick-route.test.ts`.

### Pick timer and pick alerts

- **Pinned timer:** the clock bar (`data-draft-clock` in `/draft/[id]`, `OnTheClockHero compact`) is fixed under the app header below `md` and sticky from `md`. Nothing may cover it: it sits above dialogs, sheets and the pick reveal, and in a live room on a phone `--pinned-top` (`globals.css`; 0 everywhere else) is its bottom edge. Every overlay keeps below that: `DialogContent`, `AlertDialogContent`, `Sheet`, the activity drawer, the queue sheet, the draft tour and the chat dock use it. Backdrops too: they start at `top-[var(--pinned-top,0px)]`, never `inset-0`, so the clock is neither covered nor dimmed. Do the same in a new one, and let long content scroll inside it with its buttons outside the scroller (`DraftOrderReveal`: 16 teams on a phone). `useVisualViewportTop` publishes `--vv-top` so the bar follows the visible page when the keyboard opens, and `--vv-bottom` (the height the keyboard hides), which a centred overlay with a text field adds to its bottom padding (the tour cards); the reconnect banner sticks to `--pinned-top` too. While a lot is open in an auction, the bar shows that lot's clock. Timer colours come from `getThemedTimerColor` (`--timer-*`); only the broadcast uses `getTimerColor`. The bar turns green with "Your pick" on your turn, amber for the last 10 seconds, red for the last 5 (`data-tone`).
- **Server time:** `useDraftTimers` aims each tick at the next whole second before the deadline and runs again on `visibilitychange` / `pageshow`, when it also asks `/api/time` again. `syncServerClockOffset` never trusts a reply that took over 2 s, the first one included (a phone asleep during the request corrupts the estimate): it asks up to 3 times, and `useDraftTimers` asks again after 15 s while `isServerClockSynced()` is false. A forced sync replaces a request that started over 1 s earlier, whose late reply is ignored. The room refetches when it becomes visible.
- **In-app alerts:** `usePickAlerts` says "You're up next" and "Your Turn!" once per turn (toast, sound, `navigator.vibrate`), never on opening the page. `usePickAlertSetting` is one switch per account in localStorage `draft:pick-alerts:<userId>` (default on) for these, the title flash and the time warnings; sound keeps its own mute button, and the auto-pick notice always shows. `PickAlertsSwitch` is the switch (desktop sidebar, phone Activity tab); it follows the same account in other tabs (`storage` event). Under it, while alerts are on, `NotificationPrompt` offers the browser permission for `showTurnReminder`, the reminder an open room shows when its tab is in the background.
- **Web Push** sends one neutral text, "Your turn came up" (or "Your turn to nominate came up"): never a draft, team or account name, and never a claim about now, so it can arrive late or on a device that somebody else uses. Keep it so. It is off, with no word about it in the UI, until `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:` or `https:`) are set, migration `074` is applied and the app is redeployed (the public key is built in). `pushDraftTurn` (`src/lib/draft-push.ts`) reads everything itself, so any caller may report a turn: `/api/discord/notify` (kinds `draft` and `turn`), the tick route, and the cron for every running draft (which covers the end of a night pause). Call it only inside `afterResponse`; it never throws. `claim_push_turn` claims each turn once, and only the current turn of a running draft; an undo or a reset frees the claim, a pause and resume do not, and a caller that reached no device gives it back. After the claim every condition is checked again. A push service keeps an alert for the time left (15 minutes in an untimed draft), never into the night pause. It never says who made the pick before or how. `src/lib/web-push.ts` encrypts (RFC 8291) and signs with `node:crypto` and calls only the known push services (`isPushEndpoint`).
- **Push on the device** (`src/lib/push-notifications.ts`, card in `NotificationPrompt`): turned on by a tap only, per device and per account. `public/push-sw.js` has its own scope `/push-alerts/`, no cache and no fetch handler; it is not the PWA worker. `AuthContext` calls `turnOffPush(userId)` on every load and session change, which ends the alerts unless they are for this account (localStorage `draft:push-account`, the account id, kept only while alerts are on). The worker knows no account; a tap opens the room. iPhone and iPad need the Home Screen app, and the card says so. Guests get no push. `isPushOn()` reads the device each time, so the room's own background reminder comes back when another tab turned push off.
- Tests: `tests/web-push.test.ts`, `tests/draft-push.test.ts`, `tests/push-worker.test.ts`, `tests/push-device.test.tsx`, `tests/api/push-routes.test.ts`, `tests/migrations-push-alerts.test.ts`, `e2e/pick-timer.gate.ts`, `tests/components/pick-alerts.test.tsx`, `tests/components/draft-order-reveal.test.tsx`, `tests/server-clock.test.ts`.

### Host skip, undo and reset (migration `20261211120000_host_skip_and_rollback_cleanup.sql`, 057)

- **Host Skip** calls the `host_skip_turn(draft)` RPC (`advanceTurn()` in draft-picks-service). It runs `system_timeout_skip` in `wishlist_then_skip` drafts (owed make-up pick recorded) and `system_advance_turn` otherwise. Never write `current_turn` from the client.
- **Skip nomination** (`skipNomination()`, `host_skip_nomination` RPC, migration 067): host only, in an untimed auction with no live lot; it sends the turn the host sees, and the server refuses a turn that has passed. Until 067 is applied the button says it is not available yet.
- **End Draft** works with short rosters: the confirm names each short team. **Auction pause** (067): a pause freezes the live lot (`auctions.paused_at`) and the resume moves `auction_end`; bids are refused while paused.
- **Skip never loops** (migration `20261211140000_host_skip_only_team_left.sql`, 059): in a snake draft without `wishlist_then_skip`, `host_skip_turn` refuses to skip the only team that can still pick ("No other team can pick. End the draft to finish it.", shown to the host as is). The turn used to come straight back and `current_turn` grew without end. When no team can pick, the skip completes the draft.
- **Client budget reserve** (`getMaxAffordableCost` in `src/utils/budget-feasibility.ts`) is stricter than the server (cheapest card per later slot, one per species when formes exclude each other (`openSlotCosts`), against 1 point per slot in `make_draft_pick`). `unsafeFormes` adds the formes within that maximum whose cheaper sibling the reserve counted: the sibling leaves the pool with the pick, so they are blocked too (`unsafeIds` in the pool grid, the affordable filter and `handleInitiateDraft`). The queue uses `unsafePicks`, the same check without that maximum (`QueueContext.unsafeIds`; draft-tick runs it for exclusive formes), and `system_make_pick` refuses every queued or automatic pick that turns a fillable roster into one that cannot be filled (`pick_strands_roster`, 066, on top of `draft_can_fill`); the tick then tries the next queued Pokemon. Its error text must not contain "turn": draft-tick reads that as "the turn moved". A coach's own pick (`make_draft_pick`) keeps the 1 point per slot rule on the server. When the roster can no longer be filled, there is no reserve and the maximum is the whole budget, so the client never locks a team the server lets pick (that left a draft live for ever, 2026-12-11). Tests: `tests/draft-never-ends.test.ts`.
- **Host flag**: `?isHost=true` is only a hint until participants load; after that `participants.is_host` decides (`useDraftSession`). `updateTimerSetting` throws when the update changed no row. `endDraft` on zero changed rows re-reads the draft: already completed is a no-op (the last pick may have finished it), still running is an error (write refused). Ping toasts "Ping Sent" only when `send()` returned `ok`.
- **Undo** is gated on the `drafts.allow_undos` column (default true), on client and server. `settings.allowUndos` was never written; do not gate on it.
- **Rollback cleanup** is in triggers: `drafts_clear_skip_state` (reset to setup, or the turn moving back, deletes the rolled-back `draft_owed_picks` and clears `timeout_penalty_pending`) and `picks_requeue_wishlist` (a deleted pick becomes available again in every queue).

### League clock rules (all optional `drafts.settings` keys; absent = old behaviour)

Set on create-draft ("League rules" panel, `src/app/create-draft/league-rules.tsx`; "League of Rage" preset; `tests/draft-presets-feasibility.test.ts` checks every built-in preset passes the feasibility check) and validated by `createDraftRequestSchema` + `/api/draft/create`. Migration `20261201120000_skip_makeup_price_caps_auto_draft.sql` (056) holds the SQL.
- **Timer**: `timeLimit` 0 or 15 s-24 h (`PICK_TIMER_PRESETS` in `src/lib/draft-clock.ts`). No host path to change it mid-draft yet.
- **Night pause**: `quietHours = { start: 'HH:MM', end: 'HH:MM', timeZone }`. `src/lib/draft-clock.ts` (`effectiveElapsedSeconds`, `turnDeadline`, `quietStatus`) excludes those windows (DST-correct via Intl, windows may cross midnight). draft-tick and `useDraftTimers` both use it, so the client countdown freezes overnight. DST: a boundary inside a skipped hour resolves after the jump, inside a repeated hour to its first occurrence. Manual pause/resume: `drafts_server_turn_clock` (056) keeps server-owned `settings.turnClockSegments` / `turnResumedAt` / `turnPausedAt` per turn (clients cannot drop or forge them; cleared on turn change), and `turnElapsedSeconds` sums them quiet-hours-aware, so a resumed turn keeps exactly the time it had (penalty turns too). Pass `turnClock: draft.settings` to `useDraftTimers`. The 053 back-dated `turn_started_at` and `pausedRemainingSeconds` remain for older readers.
- **Timeout action**: `timeoutAction = 'autopick'` (default: wishlist, else the best affordable Pokemon by points through `system_autopick_best`, which only takes a pick after which the roster can still be filled under its points, tier slots and price caps with one forme per species (`draft_can_fill`; the migration test compares it with trying every roster); the cheapest legal one through `system_autopick_cheapest` until migration 066 is applied) or `'wishlist_then_skip'`: wishlist, else `system_timeout_skip`, which appends to `draft_owed_picks` and sets `teams.timeout_penalty_pending`. `skipPenaltySeconds` is that team's next limit; any pick clears the flag.
- **Make-up round** (`wishlist_then_skip` only): turns after `teams x maxPokemonPerTeam` belong to `draft_owed_picks` rows in id (skip) order. `get_current_team_id` (SQL) and `teamIdForTurn` / `upcomingSnakeTurns(..., makeupQueue)` (`src/utils/draft.ts`, queue from `fetchMakeupQueue` in draft-picks-service) must agree. A make-up skip re-queues once (attempt 2), then the slot is forfeited. The draft completes when the queue is used up or nobody can pick.
- **Price caps**: `priceCaps = [{ minCost, maxCost?, maxCount }]` (no maxCost = no upper bound; the create-draft UI sends an exact price when the upper box is empty). Enforced by `make_draft_pick` / `system_make_pick` and `draft_team_pick_options` via `draft_price_cap_error`; mirrored by `priceCapError` (`src/lib/draft-feasibility.ts`), feasibility, `useBudgetValidation` and `src/lib/queue-validity.ts`. `/api/draft/create` rejects them for auctions (400); the create-draft panel hides them there.
- **Auto-draft from queue**: a row in `auto_draft_opt_ins` (069; before it `participants.auto_draft`, which both readers fall back to), set only through the `set_auto_draft(draft, enabled)` RPC (`src/lib/auto-draft.ts`). draft-tick picks that participant's first valid queued Pokemon on the first tick of the team's turn (the cron runs every five minutes). `getAutoDraft` falls back to the old column only when the table is missing; any other failed read throws, and the room hides the switch and asks again every 15 s, because "off" would be a guess.

### Commissioner power-rules (optional `drafts.settings` keys; absent = off)

Tera Captains, separate Mega / forme pricing and complex bans (migration `20261227140000_league_power_rules.sql`, 062). Pure logic and zod shapes in `src/lib/league-rules/`; always read them with `readLeagueRules(settings)`, which turns every rule off when a key is absent, null, malformed or `enabled: false`. Tests: `tests/league-rules-*.test.ts(x)`.
- **Where they are set**: create-draft "League rules" panel (`PowerRulesFields` in `src/components/league/power-rules/PowerRulesEditors.tsx`, validated by `createDraftRequestSchema` and `/api/draft/create`), then league admin > Settings (`LeaguePowerRulesPanel`, `GET`/`PUT /api/draft/[id]/rules`, host or league commissioner, strict body `teraCaptains` / `complexBans` / `quietHours`). Coaches declare captains on their league team page (`TeraCaptainsCard`, `PUT /api/draft/[id]/tera-captains`, team owner only; after `declarationDeadline` only a captain that left the team can be replaced and the others stay: `captainWindow` / `checkCaptainChange`, shared by card and route. A departed captain's pick id holds the open slot, so readers filter by the current roster). Writes go through `mergeDraftSettings` (`merge_draft_settings` RPC, service role) so they never overwrite `teamSheets` or the server turn clock.
- **Tera Captains** (`teraCaptains`, declarations in `teraCaptainDeclarations[teamId] = { pickIds, declaredAt }`): `checkCaptains` enforces count, ineligible Pokemon and the per-captain / combined point caps. Only declared captains may Terastallize, never into `teraBannedTypes`.
- **Forme pricing** (`formePricing`): `shared` (default) = the species-only pool. `separate` adds the formes of pool species as their own picks (Megas only where `getPrepRules(formatId).megas`, never battle-only formes), priced by `prices[slug]` or the format; fixed at creation (snake drafts with a built-in pool only; 400 for auctions and custom pools). The create route stores `groups` (draft id -> species slug). With `exclusive` (default) the `picks_forme_exclusivity` trigger rejects a second forme of a species and sets the siblings' `pokemon_tiers.is_legal = false` (restored on undo); the draft room (`useFormePricedPool`) adds the formes and labels locked siblings "<Mega Charizard X> taken". `allDraftedIds` still counts real picks only.
- **Complex bans** (`complexBans`, up to 100): a move, ability, item or Tera type, for every Pokemon or listed species. Names match through `ruleNameKey` (Mega / regional / hyphenated spellings agree). Messages read "Cinderace may not have the ability Libero."
- **Enforcement points**: Matchup Prep gets the rules from `PrepWorkspace` (`leagueDraftId` prop -> `useLeagueRules` -> `LeagueRulesProvider`): Build tab set errors (`setViolations`) and an amber "Check these league rules" box in `OwnTeamPaste` (`pasteViolations`). Rules only flag: they never block own-team autofill or an import in closed team sheets.
- **Night pause** after creation is edited in the same panel (`quietHours`). Discord draft posts use `discord_settings.quiet_hours`, else the draft's night pause, to drop mentions.

### Draft chat

One room per draft on `/draft/[id]`, gated by `isFeatureEnabled('teamChat')`. Migration `20261129180000_draft_chat_ready.sql` (054) holds every rule; the client only mirrors them:
- **Who:** players (`participants.team_id` set) and the host (`drafts.host_id`) read and write; spectators, public-draft viewers and anon see nothing (`public.is_draft_chat_member()`, also used by the `chat:` Realtime SELECT policy). Guests see "Sign in to chat."
- **When:** writable (send and delete) while the draft is `setup` / `active` / `paused`; read-only (history only, no deletes, no delete buttons) once completed, cancelled or deleted.
- **Limits:** 1-280 chars after trimming, `message_type = 'text'`, 1 message / 2 s and 30 / 5 min per sender (trigger, SQLSTATE `PT429` = HTTP 429, shown as "You're sending too fast."). Sends are counted in the client-inaccessible `chat_rate_events` ledger, so deleting a message does not free a slot. Delete: sender or host. No edits.
- **Client state:** `useDraftChat` clears messages on any room or account change. Each history fetch replaces the list; only INSERT/DELETE events received while that fetch was in flight are replayed on top, so a delete missed while offline disappears on reconnect. Fetches are sequenced: a response older than one already applied (a slow initial fetch landing after the reconnect fetch) is discarded.
- **UI:** `src/components/draft/DraftChat.tsx`. Phones also get a Chat button with unread badge in `MobileTabBar`. The floating feedback button is hidden on `/draft/*`, `/spectate/*` and below `md` (it covered Send and the tab bar). Lobby and completed: inline panel below the lobby card / results. Drafting / paused: header toggle (`data-chat-toggle`, unread badge) opening a bottom sheet on mobile and a bottom-right drawer on desktop. `lastReadAt` and local mute live in `localStorage` (src/lib/draft-chat.ts).
- **Read marker:** `markRead` (useDraftChat) only moves `lastReadAt` to the newest message's `created_at`, and does nothing in an empty room. Never fall back to `new Date()` there: it changed on every pass, re-ran the effect forever and, on the React 19 that Next's App Router bundles, crashed every room with error #185 (2026-12-10).
- Do not revive the legacy chat RPCs (`send_chat_message`, `add_message_reaction`, `remove_message_reaction`, `get_chat_messages`).

### Spectating

- **Spectate opens the room in one click.** Public lists go to `/spectate/CODE`. On `/join-draft` the Spectate button joins as a spectator at once (password checked by the server) and opens `/draft/CODE?spectator=true`; it is never a toggle before Join Draft. The room lobby offers Spectate signed in and signed out. The sidebar hides Join Draft on `/spectate/CODE`.
- **Prices on `/spectate/[id]`**: rosters show `picks.cost` (what was paid), or the tier in a tiered draft. `TeamRoster` says "price unavailable" when no cost or tier was saved, never 0. The pool (`SpectatorDraftGrid`) shows the draft's saved `pokemon_tiers` prices (`WaiverService.readSavedPrices`, read only), else the format's price for drafts from before prices were saved; custom pools load through `custom_format_id`.
- Tests: `tests/app/spectate-prices.test.tsx`, `tests/app/join-draft-password.test.tsx`, `e2e/spectate.gate.ts` (every pool image must load and be visible; `mockDraft` in `e2e/draft-fixture.ts` takes `formatId`, `drafted`, `savedPrices`, `status`, `auction` and `lotSeconds`).

### Who can see a league

A league made from a private draft is never listed (public lists and the sitemap filter on `drafts.is_public`), and `/player/[userId]` never asks for its seasons unless the viewer is that player, so a visitor's list, record and titles cover public leagues only (`getCareer(userId, { publicOnly })`, tests `tests/app/player-private-leagues.test.tsx`). It is link-only, not access-controlled: `/league/<uuid>` opens for anyone with the link (`LeagueNav` has a Copy share link button for that), and RLS lets anon read `leagues`, `teams`, `picks`, `matches`, `standings` and the `user_league_history` view. Migration 068 (`20261231130000_private_draft_visibility.sql`, not applied yet) closes that with `can_view_draft(draft)`: public, or host, participant, team owner, commissioner. From then on a private league or tournament link shows "not found" to everyone else, so server code that reads league data for a private league needs the service-role client. League sub-pages send a signed-out visitor to sign in and back (`useLeaveUnreadableLeague`); `src/app/league/[id]/layout.tsx` remounts the page when the viewer's user id changes, so an older signed-out load never redirects a member or overwrites their team; `QueryProvider` resets every cached query on a viewer change except the ones in `SAME_FOR_EVERYONE`, so no account sees rows another account was allowed to read (`tests/components/query-provider-viewer.test.tsx`). `LeagueStatsService` keeps no copy of its own: do not add a module-level cache of league data, because it hides fresh results behind `staleTime: 0`; the pages never wait for `useAuth().loading` before loading, because database reads already wait for Clerk with a limit and a blocked Clerk would leave a public league on "Loading".

### Tournaments (knockout)

`/create-tournament` -> `/api/tournament/create` makes a placeholder draft (`settings.tournamentOnly`), the host's team and a `leagues` row (`league_type = 'knockout'`, room code in `settings.roomCode`). Players join by code on `/join-tournament` (`/api/draft/join`); the host starts it on `/tournament/[id]` (`/api/tournament/start`, 2-32 players, single elimination only). Results go through `MatchRecorderModal` and `/api/tournament/report`, which advances the bracket.
- **Tournament standings**: `recalculate_league_standings` counts bracket matches (notes hold `bracketMatchId`) only when `league_type = 'knockout'`; round-robin leagues still exclude their playoff bracket (migration `20261211091250_knockout_standings.sql`). A tournament's record and rank on `/match/[id]` and `/league/[id]` come from it.
- `/tournament/[id]` loads before sign-in resolves. `loadData` queues one rerun when a full load is skipped as in flight; without it "your team" and commissioner stay unset on a direct visit (2026-12-11).
- `/tournament/[id]` refetches every 5 s in the lobby and while the bracket is live (`shouldPollTournament` in `src/lib/tournament-service.ts`), until there is a champion. It has no Realtime channel. A match the commissioner plays in needs both players to submit the same result; other matches the commissioner records alone.
- Multi-player e2e: `e2e/tournament.spec.ts` and `e2e/auction-draft.spec.ts` (see docs/LOCAL_E2E.md).
- Every open or finished match on the tournament page links to `/match/[id]`.
- **Retries**: `/api/draft/create` and `/api/tournament/create` share `src/lib/room-create.ts` (the same request within 2 minutes returns the first room, a taken code gets a new one; see "Room creation"). Store `drafts.room_code` in lower case. `start` and `create-from-draft` read the league again after a failed or lost write; `start` reopens the lobby only while the league is still `scheduled`. Tests: `tests/api/tournament-routes.test.ts`.
- **Results need both players**: a host who plays in the match submits one side through `MatchRecorderModal` (`confirm_match_side`); the match stays `scheduled` until the opponent submits the same score from View Matchup (`TournamentMatchView`), which then calls `/api/tournament/report`. The host dialog takes a winner per game but only submits a whole series; a commissioner who is not in the match records it directly. `sentResults()` (`src/lib/tournament-service.ts`) tells each player what was sent (waiting, confirm, differ, approval). Confirm resends the opponent's exact values, because `confirm_match_side` compares KO totals. A result without a winner (live scoring can end level) is refused for a knockout match and never offered for confirmation (`noWinner`). `/api/tournament/report` answers 409 to another score for a match the bracket already holds. The bracket decides first: the recorder calls `KnockoutService.reportResult` before it writes the match row, and `writeDirectResult` refuses a knockout result without a winner or with another winner or score than the bracket's; the report route always writes the match row after the bracket, so an override made meanwhile cannot leave the two different (`tests/components/match-recorder-bracket.test.tsx`). Known limit: of two Starts at the same moment where one fails, a player who joins in between can be left without a bracket slot.
- **Team sheets** live in `drafts.settings.teamSheets[teamId]` (`TeamSheetService`). The `submit_team_sheet` RPC writes nothing, and returns success, while `settings.teamSheets` does not exist (`jsonb_set` does not create the parent key; fixed by migration 067). Until that is applied: `/api/tournament/create` and `/api/tournament/create-from-draft` seed `teamSheets: {}`, and `submitTeamSheet` reads the sheet back and falls back to the host-only direct write, so the host submitting first repairs an older tournament (2026-12-11).
- `TournamentMatchView` is styled white-on-dark throughout; its `DialogContent` carries the `dark` class so it is readable in the light theme. Keep it or restyle every colour.

### League hub table and schedule

`/league/[id]` standings rows expand (chevron column; the viewer's own team opens by default) to that team's week-by-week schedule: `TeamFixtureList` (src/components/league) fed by `teamFixtures(fullSchedule, teamId)` (src/lib/league-schedule-view.ts). Every line is a real link to the matchup document, labelled Prep before the match and Recap after. The Season Schedule card rows are links too.
- A result's winner is `winnerTeamId`, never the score (scores are KO totals). On `/league/[id]/schedule` the trophy sits beside the winner's score. The commissioner override (`/league/[id]/admin`) has a Winner select and uses `overrideWinnerId`.
- **Printed scores** go through `matchScore()` (`src/lib/league-standings.ts`): the series ("2-0") when more than one game was reported or no KOs were entered, else the KO totals. `matches.home_score` / `away_score` are KO totals, 0-0 when only winners were entered, so never print them directly. Results save `notes.reportedSeries`; older rows fall back to the kept report, then to `match_games` (`gameWins`, added by `LeagueService.addGameWins`: every loader that feeds a score must go through it, the match, matchup and league team pages included). When a confirmed match holds two different series and no approved side (`seriesConflict`, the SQL does not compare series, see "Submit / confirm / approve"), no series prints or counts: KO totals and an estimated 1-0. `computeTeamRecords` takes its game difference from the same `reportedSeries()`, so saved games that contradict the accepted series or the winner never count. Tests: `tests/series-score.test.tsx`.
- **Pokemon match record** (`team_pokemon_status.matches_played` / `matches_won`): from migration 072 a trigger on `matches` counts, through `pokemon_match_results`; never add to these columns from the app. Both rosters count, brought or not. Correcting a result from before 072 does not move the win counts (those matches are marked in `pokemon_match_results_old`). Until 072 is applied `recordMatchStats` adds them once.
- `cancelled` matches render "Cancelled" (hub, schedule, matchup) and count as done for a week's Done badge.
- **Tiebreakers** (`src/lib/league-standings.ts`, popover `TiebreakersInfo.tsx`, tests `tests/league-standings.test.ts`): `tiebreakSteps()` lists the order the table really uses and `tieExplainer()` gives the "KO diff +7 to +3 vs X" / "Wins H2H vs X" / "Fully tied with X" note between two neighbouring rows. A tie note needs games played, not points, so two 0-1 teams get one. Change them together with `rankStandings`. The default order (`ko_diff`) is points, KO difference, wins, with no head-to-head.
- **League settings writes**: every client write of `leagues.settings` goes through `LeagueService.changeLeagueSettings(leagueId, change)` (reads the saved settings, compare-and-set on `updated_at`, re-applies `change` up to 3 times, then errors) or `updateLeagueSettings`, which takes only the changed keys and never `playoff`. Never write a page's copy of the whole settings object: it undid a bracket lock.
- **Season playoffs** (pure logic `src/lib/playoffs.ts`, writes in `LeagueService.seedPlayoffs` / `swapPlayoffSeeds` / `lockPlayoffs` / `reportPlayoffResult` / `syncPlayoffs`, UI `LeaguePlayoffs.tsx`, `PlayoffBracket.tsx`, `StartPlayoffsModal.tsx`; tests `tests/playoffs.test.ts`, `tests/components/league-playoffs.test.tsx`): top 4 or 8 in standings order, stored in `leagues.settings.playoff`. Never for a knockout league: its own bracket (`settings.tournament`) writes match rows with the same `bracketMatchId` values, so `changePlayoff` refuses it, `getPlayoffState` returns null and the page hides the button. Status `setup` = unlocked (the commissioner swaps seeds), `in-progress` = locked; every write goes through `changeLeagueSettings`, so swaps after the lock are refused. Known limit: RLS lets a commissioner write league settings directly. On lock and on later commissioner visits, playable pairings become `matches` rows in weeks after `totalWeeks` with `notes.bracketMatchId`; Prep and Match report links show only for those. The match row is the only source of a result: `reportPlayoffResult` syncs, compare-and-sets the row (refused when it already has another result) and `foldResults` then carries it into the bracket; never enter a winner on the bracket directly. When coaches had submitted results, the same write settles them like `approve_match_result`: `confirmationStatus: 'confirmed'` and `approvedSide` = the side that reported this score (`agreeingSide`), or `null` when neither did, and then no report counts in scouting, the MVP or Discord and both KO total columns are 0. With no submission and no early-ended series there is no report to reject, so KO totals entered on their own (an admin draw) stay; so do those of an admin draw that already turned the submissions down (completed, no winner, `approvedSide: null`). Prep links open from the viewer's own side (`myTeamId`). Scores must be a finished series for the match's `battle_format` (`isFinalSeries`), on every path: `submitMatchResult`, `approveMatchResult` and `writeDirectResult` refuse a season playoff series that is not finished, from the report's games or the caller's `series` (games won, sent by the recorder and the live scorer, which scores one game), and the report form waits for it (`playoffBestOf`). These checks run in the client: the RPCs do not know about series. So `foldResults` also never advances a match known to have ended early (`endedEarly`); the commissioner finishes it with Enter score. An admin override states KO totals and a winner, not games, so it is the commissioner's word. Every direct commissioner result, playoff or season (admin override, recorder, live scorer), goes through `LeagueService.writeDirectResult`: it refuses to change a winner the bracket already advanced, compare-and-sets the row, and settles submissions in the same write (`settleSubmissions`: `approvedSide` = the side that sent exactly this winner and KO totals, else `null`). A confirmed result that keeps its winner keeps its `approvedSide`, `null` included: both coaches can send the same score with different KOs, so never choose again. A changed winner records the side it dropped in `notes.droppedSide`, so changing the winner back restores that side. `notes.koRowsRejected` is then set (never cleared when that side had a report; without any report the original result brings the rows back): scouting and the MVP then ignore the match's `match_pokemon_kos` rows, however many overrides follow (the kill leaders card still counts them). Replacing a completed playoff winner also saves the league row (`claimBracketSlot`), and `syncPlayoffs` reads matches inside each attempt; known limit: a tab closed between those two writes. Never update a match result another way. Playoff rows never count in standings or strength of schedule, and a schedule import skips them in both the write and the admin preview (`isPlayoffMatch`). The playoffs MVP (`playoffMvp`) needs match reports with KOs; without them the banner says so. `claimBracketSlot` puts the old result back only when the bracket is known to hold another winner; after a lost answer it asks once more, then tells the commissioner to check.
- A sister conference that fails to load shows an amber notice with "Try again"; the page still renders (`tests/components/league-page.test.tsx`).
- Cross-conference matches are stored under Conference A only. `getWeekFixtures` / `getFullSchedule` add them for Conference B (`crossConferenceSourceId`). An odd split leaves one Conference B team without a cross-conference match: one with the most season matches, ties at random. `byeLabel()` (`src/lib/league-schedule-view.ts`) names the gap; a `bye` fixture has no match page and is never an open match.

### MVP table and PNG share cards

- **MVP** ("Standings | MVP" switch on `/league/[id]`; `src/components/league/LeagueMvp.tsx`, pure logic `src/lib/league-mvp.ts`, data `LeagueService.getLeagueScoutingData`, tests `tests/league-mvp.test.ts`, `tests/components/league-mvp.test.tsx`): totals from completed matches through `scoutGames` (never a second report reader). One row per Pokemon and team. KOs include passive ones (shown apart), Bring % counts only games with a bring list, a result without a game report counts as one game. Older totals (`LegacyTotals`: match -> team -> pick) stay with the team the Pokemon played for: KO rows carry the team, imported `settings.seriesTotals` go through `ownerAtMatch` (current owner with later trades undone); never use `picks.team_id` alone. Any failed read throws, so no partial table or card is shown. Megas = drafted as a Mega forme, or its Mega Stone was shown in a replay. Tera Captains = picks declared by that row's own team. The MVP table and the champion banner share `leagueMvpQuery` (`league-mvp-query.ts`): always stale, so each opens on fresh reports, and invalidated (`['league-mvp']`) by whatever records a result on the league page; the banner names nobody while it refetches, and `ShareCard`'s `loading` prop holds Download and Copy until the reports settle.
- **Weekly highlights** (`src/components/league/WeeklyHighlights.tsx` above the Results table, pure logic `src/lib/weekly-highlights.ts`, tests `tests/components/weekly-highlights.test.tsx`): KO leader, biggest win, closest match and fainted most of one week, latest week with a result first, ties named. Worked out on read from `leagueMvpQuery` and `mvpRows`, so they agree with the MVP table; never read `match_pokemon_kos` for them and never store them. A fact that is not known is left out (no KOs, a draw, one faint, a closest match as wide as the biggest win). A knockout shows no biggest win or closest match: its scores can be games won.
- **Share cards** (`src/lib/share-card.ts` draws, `src/components/league/ShareCard.tsx` previews, downloads and copies; tests `tests/share-card.test.ts`): a matchup card on the matchup page, a standings card under the MVP table and a playoff bracket / season champion card under a locked bracket, 1200x675 at 2x, drawn on a canvas in the browser. Text is cleaned by `cardText` and only ever drawn with `fillText`. `loadSprite` uses only CORS-loaded `.png` addresses with `?card=1` (an opaque copy from the service worker would block the export); a sprite that fails is drawn as initials.

### League matchup document

`/league/[id]/matchup/[matchId]` (Match preview, or recap once played) shows, for everyone: `VsBanner` (with the regulation, from `loadPublicFormatId` in `src/lib/league-format.ts`), both rosters as tall panels under their team names, `MatchHistory` (head-to-head, last meeting, last five results; a failed read, form included, says so with a retry, never "First meeting" or "No results yet") and `ScoutingHighlights` (brought, led and KO counts from completed match reports only). A recap counts only the weeks before its own in both (`beforeWeek`). Never select whole `drafts.settings` for a page anyone can open: it holds every team sheet. `loadPublicFormatId` reads the league's `settings.formatId`, else `drafts.ruleset`, and gives null (no label) when neither is a known format, which is most leagues, because `/api/draft/create` saves the format in `drafts.settings` only; `useLeagueRules` selects just its rule keys. `loadFormatId` still selects `settings` and is for Matchup Prep only. Score live and Record final stay in the banner's quiet row until recording is one flow. The two coaches get a link to Matchup Prep instead of the analysis; `MatchupAnalysis` is read-only and for everyone else. Tests: `tests/components/matchup-page.test.tsx`, `tests/match-history-reads.test.ts`.

`MatchupAnalysis` holds a base-stat table (`MatchupStatTable`), merged level-50 speed tiers (`MatchupSpeedTiers`) and a damage calculator (`MatchupDamageCalc`), all in `src/components/league/`. Pure maths lives in `src/lib/matchup-calc.ts` (`level50Stat`, `speedBenchmarks`, `damageRange` on `@smogon/calc`; tests in `tests/matchup-calc.test.ts`). Base stats, types and abilities come from the static dex (`usePokemonIndexById`). The calculator takes a custom move (power, type, category) and labels results as estimates: no items, abilities, weather or spread reduction. The two calc panels load through `next/dynamic` so `@smogon/calc` stays out of the page chunk.

### Draft room, SEO pages, invites, mock draft

- **Draft room panels** live in `src/components/draft/room/` (`TeamsStrip` budget/slots strip, with the viewer's average points per open slot; its phone chips are 164 px so two teams and a peek of the third fit at 390 px, Next sits right after the name, and it scrolls to the team on the clock and its neighbour; when full rosters lie between them the header says "Next: <team>" (`data-testid="next-team"`), and a team that picks twice at the end of a snake round shows both Now and Next, `PickFeed`, `PoolQuickFilters`, `TypeChart`, `RoomSprite`, `useJustPicked`, pure helpers in `room-logic.ts`) and `MobileTabBar` (bottom tab bar on phones). Auto-draft early tick: when the signed-in user has auto-draft on and their turn starts, `/draft/[id]` POSTs `/api/draft/[id]/tick` from that user's client so draft-tick picks from the queue at once instead of waiting for the five-minute cron.
- **Phone bottom bars**: `MobileBottomNav` and the draft room `MobileTabBar` carry `data-mobile-bottom-bar`; the site footer (`src/app/layout.tsx`) adds bottom padding below `md` when one is present, so the disclaimer is not hidden behind the bar. Put the attribute on any new fixed bottom bar.
- **Team needs** (`draftNeeds` in `src/lib/team-analysis/draft-needs.ts`, UI `src/components/draft/room/TeamNeeds.tsx`, tests `tests/draft-needs.test.ts`): 3+ shared weaknesses (certain abilities only), fastest base Speed ("base Spe", never a calculated stat) and role badges that follow `getPrepRules(formatId).doubles` (doubles: Intimidate, Speed control, Fake Out, Redirection; singles: Hazards, Hazard removal, Speed control, Intimidate). `variant="strip"` (one scrolling row) below `md`, `card` in the sidebar; live room and mock draft.
- **Draft keyboard shortcuts** (`src/hooks/useDraftHotkeys.ts`, the only shortcut hook; legend `HotkeyHelp`; tests `tests/hooks/useDraftHotkeys.test.tsx`): `/` search, arrows move the highlight, Enter calls the same handler as a click (so the confirm step always follows and a held Enter never confirms), Q queues, Esc clears, ? opens the legend. Ignored while typing (except Esc, and Up / Down in the pool's own search, which step into the filtered results; Enter in a field never selects) and with Ctrl / Meta / Alt. Pools over 100 are virtualized: `VirtualizedPokemonGrid` scrolls to a highlighted row by index when it is not mounted, once per highlight, so the mouse can still scroll away (`tests/components/pool-keyboard-scroll.test.tsx`).
- **Auction safe bid** (`maxSafeBid`, `bidProblem`, `QUICK_BIDS`, `isUrgent` in `src/utils/budget-feasibility.ts`, tests `tests/components/auction-bidding.test.tsx`): budget - (open slots - 1) x minimum bid, never below 0; no open slot = 0. The minimum is 1, the reserve `place_bid` keeps on the server (0 in tiered drafts). +1 / +2 / +5 bid at once and are disabled above it. The urgency ring shows for the last 5 seconds and pulses only when motion is allowed; the digits and progress bar turn the same red then, through `getAuctionTimerColor` (`src/lib/draft-animations.ts`), never `getTimerColor` alone (a percentage of the lot, so a short lot stayed green).
- **Pool card height rule**: `PokemonCard` has a fixed height per size (`CARD_HEIGHTS` 200 / 260 / 340 px) and `VirtualizedPokemonGrid` estimates rows from the same numbers with no `measureElement`. The name is a fixed two-line block (`line-clamp-2 h-[2.5em]`) so "Mega Charizard Y" shows in full; never let card content change the card height.
- **Phone layout rules (league)**: the five `LeagueNav` tabs fit one row at 390 px without scrolling (`e2e/redesign-phase1.gate.ts`); in `VsBanner` the main button is full width below `sm` and the other actions share one compact row under it; long team and Pokemon names wrap to two lines (`line-clamp-2 break-words`) rather than truncate.
- **SEO pages**: `/formats`, `/formats/[id]` and `/guides/how-to-run-a-pokemon-draft-league`. Copy, listing order, FAQ and helpers live in `src/lib/seo/format-content.ts`. The suggested budget on each format page is derived from the built-in pool, never a fixed number: `pageBudget` is the larger of `suggestedBudget` (cheapest full draft plus 10%, `minimumFillBudget`, 8 coaches x 8 Pokemon for doubles, 8 x 10 for singles) and 65% of what an equal share of the top-priced Pokemon costs, rounded up. Only the pages use `pageBudget`; the mock draft uses `suggestedBudget`. `/formats/[id]` filters its pool by name with `FormatPoolSearch` (`src/components/formats/`); every row is still in the server HTML. These pages render inside the root `<main>`: never add another `<main>`.
- **Draft visibility**: `drafts.is_public` comes only from the "Public draft" checkbox on the create-draft Review step (`formData.isPublic`, default `false` = private). The "What happens next?" copy reads the same value. Public drafts are listed on `/watch-drafts` and can be spectated signed out (RLS `drafts_select_public_for_discovery`); never default it to `true` or hide the control.
- **Public active lists** (`/watch-drafts`, `/lobby`, `/spectate`; `src/lib/public-listing.ts`, tests `tests/public-listing.test.ts`): only drafts touched in the last 24 hours or with a turn still running, night pause included (`isListedActive`), never our own QA rooms (`isTestRoom`: "QA test ..." or "test ... delete me"), and hosts by username or "First L.", never a full name (`listedName`). Nothing is deleted: room pages and completed history are not filtered. The query reads up to 500 rooms from the last 7 days and `forPublicList` filters before it applies the list's limit. An empty list says so and links to `/mock-draft`. `isDraftLive` (`src/utils/draft.ts`) gives the Live / Idle badge from `drafts.updated_at` with the same 24 hours.
- **Pokemon names in the pool**: `Pokemon.name` stays the title-cased slug ("Charizard-Mega-Y"; picks, sprites and CSV matching depend on it). Render it through `formatPokemonName()` (`PokemonCard` and its aria-labels, `PokemonDetailsModal`, `DraftConfirmationModal`, `PickFeed`, `DraftBoard`, `TeamRoster`, `RoomSprite` alt text, pick toasts, auction panels and mock draft do); never rewrite `name` itself.
- **Pokemon display names**: `formatPokemonName()` (`src/utils/pokemon.ts`) writes Megas and regional forms naturally ("Mega Charizard Y", "Hisuian Zoroark", "Paldean Tauros") and keeps other forms hyphenated ("Rotom-Wash"). PokeAPI default-form slugs in `DEFAULT_FORM_SPECIES` show as the species ("mimikyu-disguised" → "Mimikyu", "maushold-family-of-four" → "Maushold"). Room codes use `font-mono slashed-zero` (the alphabet has both O and 0).
- **Signed-out `/create-draft`**: Create free account (primary, `/sign-up`), Sign in, Try a mock draft; the first two come back to `/create-draft` with its query (`tests/app/create-draft-signed-out.test.tsx`). Setting up before signing in is `/start-league`.
- **Invite flow**: signed-out invitees go to `/sign-in` or `/sign-up` with `?redirect_url=/join-draft?code=...`; only same-origin paths pass `sanitizeRedirect()` (`src/lib/safe-redirect.ts`). `InviteShareButton` (src/components/draft) copies the link, a Discord-ready invite or uses native share; `/api/og/invite` renders the link preview image.
- **Joining** (`/api/draft/join`): a spectator who takes a seat before the start is seated by `join_draft_atomic` (067, which updates their participant row; never delete that row, wishlists cascade from it; until 067 is applied they stay a spectator); a display name already used in the room gets " (2)"; the preview's `hasTeam` makes `/join-draft` offer "Open draft room". Full and started rooms say so before the form. Funnel events: `invite_viewed`, `join_failed` (a reason code, never the message), each with a lowercase `roomCode`. The dashboard and `/my-drafts` show "3/8 joined" and "Ready to start" from 2 teams. Tests: `tests/api/draft-join-seat.test.ts`, `tests/app/join-draft-room-states.test.tsx`.
- **Draft room 404 rule**: `src/app/draft/[id]/layout.tsx` looks the room up as anon for the link preview only. Anon reads public drafts only, so "no row" also means "private room": never call `notFound()` there (it made every private room a 404 for host and players, 2026-11-24 to 2026-12-10). The page shows its own "Draft room not found" after the signed-in load, with "Join with this code"; a failed load says so and offers Try again (`tests/components/draft-room-load.test.tsx`).
- **Lobby (status `waiting`) on `/draft/[id]`**: members see `InviteShareButton` (copy link, copy for Discord, native share) with seats left; host/admin get a full-width Start button from 2 teams ("Start Draft with N of M teams"); a solo host is pointed to `/mock-draft`. A team joining raises a toast, a browser notification when the tab is unfocused and permission is granted, and a `(n/m)` count in the tab title. There is no server-side notice to an absent host (no email or web push on join).
- **Mock draft** (`/mock-draft`, public): a full snake draft against bots, entirely client-side. Pure, seeded engine in `src/lib/mock-draft/engine.ts` (snake order, per-id uniqueness, points budget reserve assuming rivals take the cheapest Pokemon, pool-sized tiers) and bots in `bot-strategy.ts`; UI in `src/components/mock-draft/`. The pool comes from the static `/data` files via `fetchPokemonForFormat`; there are no Supabase calls, and an in-progress mock resumes from `localStorage` key `mock-draft:v1` (one in a hidden format stays playable, but its Try again goes back to setup). Practice tools in `MockBoard`: pool rows show Speed, BST and abilities (`MockPokemon.speed` / `abilities` / `attack` / `specialAttack` / `bulk`, optional so old saves load), filters for points or tier, speed and stat-based role plus a sort, a Queue button per row with a reorderable queue (`MockDraftState.queue`, kept through `restoreMockDraft`; with a timer the first legal queued Pokemon is drafted, else the highest-priced legal one, with a toast; `state.clock = { turn, deadline }` is the pick's absolute deadline, saved with the draft, so queueing or reloading never gives time back and only a new turn starts a new one), a line that says why rows are greyed out ("Max 20 pts (keeping points for 1 more pick).", or the open tiers) with "Nothing affordable here" and Clear filters when the filters leave no legal Pokemon, a Confirm pick step, Undo (`undoLastUserPick` replays the picks before the user's last one), a Quit confirm, a draft-order strip with `picksUntilSeat` (inside the sticky bar, so scrolling never cuts it), weak spots and average points per open slot. The search clears after a pick; the pool list has a fixed height so bot picks never move the page. Phones get a mini roster strip with avg pts/slot above the pool. Tests: `tests/mock-draft-practice.test.ts`, `tests/components/mock-board-practice.test.tsx`, `tests/app/mock-draft-clock.test.tsx`.

### League matchup document

`MatchupAnalysis` composes these panels from `src/components/league/`, each fed one `MatchupMon[]` list (both rosters) built there:
- `MatchupStatTable.tsx`: one table for both teams (sprite, name, team, types, six base stats, BST, draft cost), sortable on every number column, sticky first column, scrolls sideways on phones.
- `MatchupSpeedTiers.tsx`: both teams merged, fastest first, with level-50 Speed at 252 EV + nature, 252 EV neutral and 0 EV.
- `MatchupDamageCalc.tsx`: attacker from one team, defender from the other, a custom move (power, physical/special, type) and EV presets (uninvested, max offence, max bulk).
- **Maths**: `src/lib/matchup-calc.ts` (`level50Stat`, `speedBenchmarks`, `damageRange`; tests in `tests/matchup-calc.test.ts`) wraps `@smogon/calc` Gen 9. It passes our base stats and types as overrides on a carrier species, so forms and Megas work and no item is applied. Optional `CalcSide` fields (`ability`, `evs` + `nature`, `boosts`, `teraType`) and `spread` / `weather` / `gen` / `level` on the input are for Matchup Prep; the matchup page passes none of them, so its UI still labels the result an estimate: no items, abilities, weather, terrain, screens or spread reduction. The move is a flagless carrier, so contact, sound and punch abilities are not applied.
- **Bundle rule**: `matchup-calc.ts` imports `@smogon/calc` (about 127 KB minified). `MatchupAnalysis` and `MatchupStatTable` import only its types; the speed and calculator panels load through `next/dynamic`. Do not import a value from it there or in the page.
- **Data**: stats, types and abilities come from the static dex (`usePokemonIndexById`), with no PokeAPI call. A pick that is not in it shows `-` in the table and is left out of the speed list and the calculator.

### 1v1 Picks & Bans (`/vgc-draft`)

No-login 1v1 VGC picks and bans, linked from the home CTA row and the footer (Play). Setup is one screen (`PbSetup`): guest name, regulation (`PB_FORMATS` in `src/lib/picks-bans/catalog.ts` = every `category: 'vgc'` format, Champions first), Bo1/Bo3/Bo5, Standard or Fearless, then Practice vs bot, Create room or Join with code.
- **Engine** (`src/lib/picks-bans/engine.ts`, pure, shared by browser and server): `applyAction(state, cmd, legalIds)` is the only state change and returns `{ok, state} | {ok: false, error}`. The turn order is data: `VGC_STANDARD` = bans 0-1-0-1-0-1, picks 0-1-1-0-0-1, bans 1-0-1-0-1-0, picks 1-0-0-1-1-0, relative to the game's first seat (6 bans and 6 Pokemon each). Game 1's first seat is the seed's low bit; each later game starts with the previous loser. Fearless locks every Pokemon picked in earlier games (`lockouts`, with game and player for the "Used in Game 1 by Kai" label); bans never carry over. Both seats report the winner and it counts only when they agree. The series ends at a majority (`winsNeeded`); `nextGame` after that is a rematch (fresh series). `restoreSeries` replays a stored series through the reducer. Bot: `src/lib/picks-bans/bot.ts` (mock draft `scorePokemon` + seeded jitter: picks for itself, bans the opponent's best). Tests: `tests/picks-bans-engine.test.ts`, `tests/picks-bans-ui.test.tsx`.
- **Practice** runs entirely in the browser; the player is seat 0, the bot seat 1, and the bot confirms whatever winner the player reports. Saved in localStorage `vgc-draft:practice:v1` (validated by `restoreSeries`); setup choices in `vgc-draft:setup:v1`, queues in `vgc-draft:queue:<practice|CODE>`.
- **Online rooms**: table `pb_rooms` (migration `20261227130000_pb_rooms.sql`, 061; service role only, no client grants) holds the series JSON, a CAS `version`, sha256 hashes of the two seat tokens and `expires_at` (48 h). Routes (`src/app/api/pb/rooms/`, helpers in `src/lib/picks-bans/rooms-server.ts`): `POST create`, `GET [code]`, `POST [code]/join` (seat 1 by name, or reclaim a seat with its token), `POST [code]/action` (`{version, action}`; the seat comes from the `x-pb-token` header, never the body; legality from `getServerFormatPool`). Errors: 400 invalid, 403 `bad_token`, 404, 409 `room_full` / `waiting_for_opponent` / `stale_version` (with the current room), 410 `room_expired`, 413, 422 engine code, 503 `rooms_unavailable` (no service key, table not migrated, database down; the UI then offers practice). Rate limits `/api/pb/rooms/create` 20/h, `/api/pb` 240/min; `/api/pb/(.*)` is public in the middleware. Clients poll `GET` every 2 s while the tab is visible (no Realtime: anon private channels are not allowed). The seat token lives in localStorage `vgc-draft:seat:<CODE>`, so a reload keeps the seat; losing it loses the seat. Invite link: `/vgc-draft?room=CODE`. Tests: `tests/picks-bans-rooms.test.ts`.
- **UI** (`src/components/picks-bans/`): sticky turn bar (phase, whose turn, turns until your next pick, series score, top of queue), full turn track (your row first; each row holds only that player's turns in the same equal columns after a fixed label column, and an open slot shows its turn number, so the order stays readable; names wrap, `e2e/vgc-board.gate.ts`), 3-column pool at 390 px with search and type filter, a bottom sheet per Pokemon with Ban / Pick / Queue (never an instant action), a personal queue that is never auto-submitted, winner reporting, series history, and an end panel with both teams, Copy Showdown paste (own team, see Playable export below), mock draft and league links. No CTS in 1v1 (open team lists by design).
- **Playable export** (`src/lib/vgc-preset-sets.ts`, pure; UI `src/components/picks-bans/PlayableExport.tsx`; tests `tests/vgc-preset-sets.test.ts`): "Copy playable Showdown team" gives six full sets, "Species only" is the old `showdownPaste` text unchanged, "Preview sets" shows them. `playableSets` takes a curated preset per species, else a deterministic legal fallback from the format's movepool and base stats. Item clause always holds and at most two Mega Stones are given, in pick order. A preset with a status move never lists an Assault Vest or Choice item (tested). In Champions the Stat Points sit on the `EVs:` line and a Mega is its base species plus the stone. It needs no login and no request beyond the static `/data` files.
- The setup is server-rendered (`VgcDraft`, `roomCode` prop) and the board (`PbSeries`) loads through `next/dynamic`; never put the setup behind a loading state.
- Not built: spectator/OBS board, QR code, turn timer and timeout auto-pick, result card image, usage-based sets, "opponent disconnected" banner.

### Match reports (Showdown replays and Switch / YouTube VODs)

`/league/[id]/matchup/[matchId]/report` (linked as "Report result" next to Score Live / Record Final). One model for both platforms, `src/lib/match-report.ts` (pure, tests `tests/match-report.test.ts`): a `ReportGame` is a list of faints (`victim`, optional `killer`, `credit` Direct / Passive / None) plus `brought` per side; roster Pokemon are pick ids, off-roster ones `species:<Name>`. `gameTally` gives per-Pokemon K/D in the shape `MatchKOService.recordMatchStats` takes (moved there from `MatchRecorderModal`, which now calls it); `survivors` is the "4-2" game score; `gameErrors` blocks submit (no winner, more KOs than faints, over `bringSize`).
- **Showdown parser** (`src/lib/showdown-replay.ts`, pure, tests `tests/showdown-replay.test.ts`, `PARSER_VERSION`): reads the SIM protocol log, credits by stint so an Illusion reveal moves credit to the real Pokemon, handles hazards, weather, status / Toxic Spikes, Future Sight, Perish Song, Destiny Bond, recoil, Rocky Helmet, Life Orb, self-KO, friendly fire, Revival Blessing, forfeit, ties and Bo3 (`uhtml bestof`). Credit rules: `DEFAULT_KO_RULES`, overridable per league in `settings.koRules`. `assignSides` maps Showdown players to coaches by roster overlap (not confident = the UI asks, "Swap sides"). Roster mismatches become warnings.
- **Showing a stored replay link**: only through `shownReplayUrl()` (`src/lib/replay-url.ts`), which drops every link that is not a Showdown replay; a coach can save any text through the RPC.
- **Replay fetch** (`POST /api/replay/parse`, signed in): `parseReplayUrl` validates host and id before any request (default host `replay.pokemonshowdown.com`; league `settings.replayHosts` only adds `*.psim.us`), `redirect: 'manual'`, 8 s timeout, 2 MB cap, in-memory cache. It returns the log; parsing happens in the browser. A 404 on a non-private id says to paste the full private link (ends in `pw`). Raw logs are never stored.
- **VOD entry** (`KOMatrix`): bring selector (`settings.bringSize`, else 4 for doubles / 6 for singles from `getPrepRules`), a tap matrix per side (tap = Direct, again = Passive, again = clear; a "No credit" column; Revival lets a victim faint twice) or Quick K/D steppers (their kills are recorded as direct KOs, and the UI says so). Each matrix is captioned "Fainted on <Team>"; KO-by column headers are 44 px sprites with the name in `title` / `aria-label`, and the Pokémon column is sticky, so at 390 px the table scrolls sideways to every column including No credit (a hint says so below `sm`). `YouTubePlayer` uses youtube-nocookie (added to `frame-src` in `next.config.ts` and `src/middleware.ts`) with a thumbnail fallback and an always-visible Open on YouTube link; `parseYouTubeUrl` (`src/lib/match-video.ts`) takes watch, youtu.be, shorts, live and embed links and `t` / `start` timestamps.
- **Private video bookmarks** (`src/lib/prep/vod-bookmarks.ts`, hook `useVodBook`, UI `report/VodPanel.tsx`, server schema `vod-schema.ts`; tests `tests/components/vod-bookmarks.test.tsx`, `tests/match-video.test.ts`, `tests/api/prep.test.ts`): MM:SS or H:MM:SS plus a one-line note under every match video, on the report page and in the opponent's past games (`ScoutHistory`). Stored in private prep under `prep:<match's league>:<user>:vod:<matchId>` (`vodKey`; the league the match belongs to, not the page's, so scouting from another league and both conferences find the same book), one book per account and match, never in the match report. A tap reloads the player at `youtube-nocookie.com/embed/<id>?start=<s>&autoplay=1`. Build every video URL with `embedUrl` / `watchUrl` (`src/lib/match-video.ts`): they throw on anything but an 11-character id and drop a start that is not a whole second within 12 hours.
- **Submit / confirm / approve**: the report rides in this side's submission (`submission.report` = games + gameKOs, `submission.warnings`) through `LeagueService.submitMatchResult` and `confirm_match_side`; no new match columns. Migration 060 (`20261227120000_match_reports_discord.sql`): an agreed result becomes `awaiting_approval` when the league sets `settings.requireResultApproval` (League settings: "Match results") or either submission has warnings. From 069 `confirm_match_side` also compares the series when both sides sent one; before it a 2-0 and a 2-1 with the same KO totals confirm each other (`seriesConflict`, see "Printed scores", is for those rows), and refuses (`PT409`) a submission whose `basedOn` is older than that side's saved result (only the report page sends it); `approve_match_result(match, side)` lets the commissioner finish an awaiting or disputed match from one side. A commissioner's own submission completes as before; leagues without the setting are unchanged. `settings.matchPlatform` (`showdown` / `switch` / `both`, default both) only orders the inputs.
- UI: `src/components/league/report/` (`MatchReportWorkspace`, `ShowdownReview`, `KOMatrix`, `YouTubePlayer`), render tests `tests/components/match-report-ui.test.tsx`. Desktop: player left (55%, sticky), panel right; phones: player on top, sticky score.
- **Revealed sets** (`RevealedSet`, `PARSER_VERSION` `showdown-2`, `readClues` / `resolveClues` in `showdown-replay.ts`): per Pokemon per game, only what the log shows: moves (once each; called moves, Z / Max moves and Struggle are skipped, Sleep Talk's are kept), the item it brought (Trick, Thief, Magician and Knock Off go back to the original owner; Rocky Helmet to `[of]`), ability (Mega Evolution drops the base one, so an unseen Mega ability stays unknown; an ability lost to Skill Swap, Role Play, Gastro Acid or Mummy counts again once that Pokemon switches back in; Trace gives the shown ability to `[of]`; a Transformed Pokemon's moves and ability are ignored) and Tera. Evidence follows the stint, so an Illusion reveal moves it. Only battle lines count (`EVIDENCE_LINE`), never chat, HTML or messages. Stored as optional `games[].revealed = { home, away }` keyed by pick id or `species:<Name>`: absent = not recorded (Switch games and reports made before Batch 5), present but empty = nothing shown. Replays are never re-fetched to fill old reports.
- **Record final** (`MatchRecorderModal`): a game may be saved without KOs (forfeit); once any are entered, each side's kills must equal the other side's deaths, a side loses at most what it brings (`settings.bringSize`, else 4 or 6 by format, 6 when unknown), and a winner with its whole team down is refused. `recordMatchStats` replaces the match's KO rows and games: the new rows go in first, so a failure never loses the old ones (`tests/record-match-stats.test.ts`). The middle of the window scrolls and its buttons stay on screen (`e2e/record-final.gate.ts`).
- **Persisted per game** (`buildSubmittedReport`): faints, `brought` per side (dropped before batch 4, so older reports have none), and from Showdown logs `leads` (active slots when turn 1 starts, Illusion-aware) and `tera` (`{ team, mon, type }`). KOMatrix puts the "Fainted on <Team>" heading above the sideways scroller (the table is `aria-labelledby` it).
- **Opponent scouting** (`src/lib/scouting.ts`, pure, tests `tests/scouting.test.ts`): `scoutGames(matches, teamId, legacy)` normalises completed matches into one record per game with `source: 'brought'` (the report's bring list) or `'inferred'` (no bring list: any Pokemon with a KO or faint, labelled "Seen scoring or fainting"; matches with no report become one whole-series inferred entry from `match_pokemon_kos` or `settings.seriesTotals`). A recorded `approvedSide` counts that side's report only, or none when it sent none (`null` = neither); never fall back to the rejected side. Without an approval: home's report, else away's, but none while `confirmationStatus` is `disputed` (overrides saved before they recorded an approval). `readReport` (Discord) follows the same rule, except that an automatic agreement posts both sides' replay links, the kept report's for the same game (tests `tests/discord-read-report.test.ts`). Videos come from both submissions: `ScoutGame.vodUrls` lists each different recording of a game (by YouTube id, the kept report's first) and `ScoutWeek.otherVods` those of games the kept report lacks, so a bookmark saved on the report page always has its player in Past games. `aggregateScouting` gives per-Pokemon games brought / seen, weeks, leads, Tera, direct / passive KOs, faints, `revealed` (`ObservedSet`: each value with its weeks, latest first) and replay / VOD links; `scoutWeeks` lists every completed match latest first (opponent faced, score from their side, result from `winner_team_id`, never the score). Only the scouted team's side of a report is read. Data comes from `LeagueService.getTeamScoutingData(teamId, matchIds?)`. Privacy: only completed matches' submitted reports and KO rows; never prep, Build sets or team sheets. Used by `TeamBrings` (league team page) and `OpponentScouting` (`src/components/prep/doc/OpponentScouting.tsx`, mounted in the Matchup doc; `ScoutRosterRow` per drafted Pokemon, "Not brought yet" included, and `ScoutHistory`).
- **Scouting book** (`src/lib/prep/scouting-book.ts`, pure; hook `useScoutingBook`, one instance per tab handed down; server bounds in `scouting-schema.ts`; tests `tests/scouting-book.test.ts`, `tests/components/opponent-scouting.test.tsx`): private prep key `<storeKey>:scouting:<myTeam>:<opponent>` = `{ v: 1, notes, applied }`. `notes[pickId]` is what I saw on Switch or YouTube (item, ability, Tera, 4 moves, per-week brought + note; weeks 1 to `MAX_IMPORT_WEEKS`, 52, the schedule import's limit, on client and server). `mergeFacts` shows replay facts and notes side by side with their source; a note never replaces a replay fact ("Your note differs"), and a note's week counts as brought only where no report has a bring list. **Use in prep** stores a snapshot in `applied[pickId]` (replay first, notes fill gaps; "Use my notes" when they differ), so later reports never change prep silently: the row then offers "Update prep"; Undo goes back to the set it replaced (`applied[pickId].previous`, latest first, at most 5; absent in older books) and removes the first one. "Use my notes" shows whenever notes first gives another item, ability, Tera Type (where allowed) or four moves than replay first, including a note that matches only an older replay. Applied sets feed: the speed ladder (`toSpeedMon(side, overrides, scouted)`: Scarf / Iron Ball / Booster on the benchmarks labelled "(seen)", no "Max+ Scarf" row once Booster Energy is seen, the seen ability only, Surge Surfer and Unburden rows; my read and a pasted set always win, except that an item left blank in a read means unknown and falls back to the scouted item (`readItem`, shared with the calc text, row labelled "(seen)"), and only the "Put ... in my read" button edits a read), the utility matrix (`utilityMatrix(..., seen)`, amber "Seen" pill, counts even when the movepool data lacks the move) and the calc text (`theirCalcText(..., scouted)`, set named `Scouted (Garchomp)`, Tera only with `rules.tera`). Revealed names, note fields and `toPokePaste` go through `pasteField` (`src/lib/pokepaste-parser.ts`): one line, no control characters, no leading "-", so no stored value can add a line to an exported set.

### Home, demo league and the Start a league wizard

- **Home** (`src/app/page.tsx`): one primary button, "Start a league" (`/start-league`), then "Try a mock draft now" (`/mock-draft?quick=1`) and "Explore a demo league" (`/demo/pallet-town`). `?quick=1` starts a mock at once with the defaults from seat 1; a mock in progress resumes instead. Below, `ProofTiles` (`src/components/home/ProofTiles.tsx`) draws three real share cards from the demo data with `ShareCardCanvas` (exported by `ShareCard.tsx`; `lazy` loads sprites near the viewport). Never replace them with pictures or placeholder boxes.
- **Demo league** (`src/lib/demo-league.ts` holds all data and links, UI `src/components/demo/DemoLeague.tsx`, tests `tests/demo-league.test.ts`): "Pallet Town League", sections Standings, Schedule, Teams, Prep, Bracket, Draft recap; an unknown section is a 404. The season is complete: Schedule and Teams offer results, never prep (the Prep tab shows the tool itself; tests `tests/components/demo-league.test.tsx`). A chevron on a solid 32 px strip, with a 24 px fade to its left, marks tabs past the right edge on phones; `scroll-pr-16` keeps the active tab clear of it. Static data, no Supabase calls, no sign-in links; standings and the bracket are worked out from the seeded results. Prep is the real `PrepWorkspace` with `storeKey={null}`, so nothing is saved. `TeamFixtureList` takes `hrefFor(fixture)` so the demo and the league hub link to their own pages.
- **Wizard** (`src/components/start-league/LeagueWizard.tsx`, pure state in `src/lib/league-wizard.ts`, tests `tests/league-wizard.test.ts`, `tests/components/league-wizard.test.tsx`): format and platform, draft setup, invite. `WIZARD_FORMATS` drops hidden formats, so only Champions is offered until Regulation H and Gen 9 OU are priced or replaced. State is kept in sessionStorage `start-league:v1` (survives a refresh and the sign-in detour) and read through `readWizard`, which replaces any bad field. An account is needed only to create the room. The suggested budget is `suggestedBudget` for the chosen pool; `budget: null` means "use the suggestion", and only clearing the field sets it, so a typed budget survives a change of roster size, teams or format. The field shows one line, "Minimum 200 · Suggested 225 · Yours 180" (the hint, or the error itself when the budget is under the minimum; parts that do not apply are left out), and a snake budget under `minimumFillBudget` is refused (an auction has no fixed prices, so only the general checks apply). Signed out at 390x844, "Next: Draft" stays at least 8 px above the bottom nav (`e2e/smoke.gate.ts`), so keep each step 1 choice to one line of text. It posts to `/api/draft/create`, which also returns `draftUuid`, then saves the optional webhook with `PUT /api/draft/<uuid>/discord`; a webhook failure keeps the room and offers a retry, and a saved webhook is removed from the browser. Each room's latest save (idle, saving, saved, or error with its message) lives at module level (`discordSaves`, keyed by account and draft), so a host who leaves and comes back finds the field still locked and then the outcome, a second save cannot start meanwhile, and a reply never touches another league. A failed save clears an earlier success. The webhook field and Connect Discord stay in the room view until the webhook is saved (`room.discord`, kept across a refresh). While the room is being created the whole form is locked and the reply is applied to the settings that were sent. The pending creation lives at module level (`creation`, tied to its account): a host who leaves and comes back finds the form still locked and then the room, never a second submit. While no wizard is open, `settle` writes the reply to the saved state; after an account change it is dropped and no webhook is sent. The room cannot be created before the suggested budget is known. `/create-draft` stays the full setup.
  - **Whose setup it is** (`src/lib/wizard-storage.ts`, tests `tests/components/league-wizard-accounts.test.tsx`): the saved state can hold a webhook, so it carries an `owner`. State made signed out goes to the account that signs in next; `AuthProvider` calls `claimWizard` on every session change (Clerk's own menu and expired sessions included), which deletes state of any other account. Never read or write the key directly.
  - **Bid timer**: an auction offers only `BID_TIMER_PRESETS` (`src/lib/draft-clock.ts`, shared with `AuctionNomination`; `nominate_pokemon` takes 10 to 600 s). The draft's `timeLimit` is the duration a nomination starts with (`bidSeconds`; 1 minute when no lot can use it) and also the time to nominate (draft-tick).
- **`settings.matchPlatform`** on a draft (`showdown` / `switch` / `both`) is copied to the league by `LeagueService.createSingleLeague`.

### Draft recap and grades

`DraftRecap` (`src/components/draft/DraftRecap.tsx`, data hook `useDraftRecapData`, tests `tests/components/draft-recap.test.tsx`) is on `/draft/[id]/results`, the mock draft recap and the demo league: your grade with reasons, roster, weaknesses, roles, speed, gaps, steals, every team's grade, a PNG card and next steps. After a real draft: Build sets, Export roster (species only) (full sets export from Build) and Prep Week N; `recapSteps` always names the first opponent in the link, because prep otherwise opens the opponent it last saved, and without a schedule the label is "Prep a matchup". A mock offers Run this draft with friends and the roster export, and says why Build and Prep need a real draft. When movepools fail, the gaps card lists the roles not checked with a retry (`retryMovepools`) and never claims full coverage.
- **Grades** (`src/lib/draft-grades.ts`, pure, tests `tests/draft-grades.test.ts`): `gradeDraft(teams, { pool, prepData, doubles, draftType })`. Roles 40 (`NEED_ROLES` from `draft-needs.ts`: doubles or singles list), types 20 (minus 5 for each type that 3 or more are weak to while fewer resist it), value 40 (price against the pool average of Pokemon within 25 BST). A 75+, B 60+, C 45+, else D. A part that cannot be judged (no movepools, no prices) is left out and the rest rescaled. The page explains this under "How grades work"; change both together.
- **Gaps to free agents** (`src/lib/free-agent-needs.ts`, tests `tests/free-agent-needs.test.ts`): `freeAgentsHref(leagueId, gaps)` builds `/league/[id]/free-agents?need=...`; that page parses it with `parseNeeds` and shows only free agents that fill a need, with removable chips. Without a league the gaps are plain text.
- **Recap card**: `kind: 'recap'` in `src/lib/share-card.ts`, built by `recapCard()`.

### Post-Draft Launchpad

Top of `/draft/[id]/results` (`src/components/draft/PostDraftLaunchpad.tsx`, card "Next steps"). Pure checklist model in `src/lib/post-draft-launchpad.ts` (`launchpadSections(snapshot)`, tests `tests/post-draft-launchpad.test.ts`, render test `tests/components/post-draft-launchpad.test.tsx`): every step's status is derived from real data on each visit (rosters, the league made from the draft and its schedule (`useSeasonStart`, shared with the recap), `readLeagueRules(settings)` Tera Captain rules and declarations, `GET /api/draft/[id]/discord`). Only the viewer's Hide is stored (localStorage `launchpad:dismissed:<draftUuid>:<userId>`). `#next-steps` stays on the page when the checklist is hidden or folded.
- **Commissioner checklist** (host or league commissioner): Review rosters (short rosters by name, link to the Export Teams card `#team-rosters`), Create the season (League Season / Knockout Tournament open `CreateLeagueModal` / `CreateTournamentModal`; then "Schedule ready: N weeks"; the page stays on results after creating), Open Tera Captain declarations (only when Tera Captains are on; "5 of 8 teams declared"), Post draft results to Discord (see Discord webhooks).
- **Coach checklist** (owns a team): Copy my roster (species only, one tap), Declare Tera Captains (only when on; links to the league team page), Build my team (`prep?tab=build`; done when a Build is saved in this browser), Prep Week N, the team's first match (`/league/<id>/prep?team=<mine>&opponent=<first opponent>`; draft prep `/draft/<room>/prep` without a season).
- **Split seasons** have one `leagues` row per conference on the same draft. `deleteLeague` refuses the conference that stores the shared matches while the other one exists, and removes the draft with the last league only. Look a draft's league up with `LeagueService.getLeagueByDraftId(draftId, teamId)`: with the viewer's team it returns their conference; without one, the newest league. `null` means no league exists; any failed read throws, never the other conference. The results page repeats the lookup when the viewer's team is known and after creating a season, and passes the league and its one `useSeasonStart` result to `SeasonActions` (`resolved` prop, so every prep link on the page names the same match; the draft room leaves it out and `SeasonActions` looks both up itself). While a season is not loaded (the lookup failed, or one was just created and is not read back yet: `createdFor` holds through a pending lookup and an empty retry), the page shows a notice with Try again, sets the launchpad's `leagueUnknown` so no second season is offered, and links to draft prep. Never link the id `CreateLeagueModal` returns: it is Conference A. Test: `tests/app/results-split-conference.test.tsx`.
- Guests and spectators see no launchpad. Confetti (draft room) and the share card (`DraftResults`) are unchanged.

### Match rescheduling

`RescheduleProposals` (`src/components/league/RescheduleProposals.tsx`) on the matchup page: a coach proposes up to 3 times, the other coach accepts one, the commissioner sets the time directly. Times are entered and shown in the viewer's zone with the zone named, stored as UTC. Proposals live in `matches.notes.reschedule.proposals` (status `proposed` -> `accepted` | `superseded` | `set_by_commissioner`; `confirm_match_side` keeps the key). The `reschedule_match` SECURITY DEFINER RPC (migration `20261227180000_match_reschedule_proposals.sql`, ledger 065) enforces it: only the two coaches propose, never accept your own proposal, only the commissioner (`settings.commissionerId`, else the draft host) sets. Pure mirror and tests: `src/lib/match-reschedule.ts`, `tests/match-reschedule.test.ts`, `tests/components/reschedule-proposals.test.tsx`; client call `LeagueService.rescheduleAction`. Until the migration is applied the RPC is missing: commissioner Set time falls back to the direct update, coach Propose says it is not live yet (coaches could not reschedule before either: matches UPDATE is commissioner / host only since migration 050).

### Trades and free agency center

Migration `20261229120000_trade_review_waiver_run_best_autopick.sql` (ledger 066) holds the server rules. Tests: `tests/migrations-trades-waivers.test.ts` (PGlite), `tests/trade-rules.test.ts`, `tests/waiver-rules.test.ts`, `tests/league-upkeep.test.ts`, `tests/trade-service-gates.test.ts`, `tests/waiver-service.test.ts`, `tests/components/trades-page.test.tsx`, `tests/components/free-agents-weekly.test.tsx`.
- **Trade checks** (`src/lib/trade-rules.ts`, pure): `tradeImpact(a, b, rosterRules(draftSettings))` gives points left, roster size and errors for both teams. Tiered drafts have no points anywhere (trades and claims): `rules.tiers` is set and each side must fit `slotsPerTeam` (`tierOf`, `tierError`; SQL twin `draft_tier_of`). `settings.priceCaps` also hold after the draft, for trades and claims (`rules.priceCaps`, `priceCapsError`; SQL twin `roster_price_cap_error`); a team already over a cap is refused only what makes it worse. `TradeBuilder` (`src/components/league/trades/`) uses it for a new offer, a counter (prefilled; `TradeService.counterTrade` calls `counter_trade`, which closes the original and sends the new offer in one transaction) and Accept. The database checks the same (`check_trade_internal`, changes nothing) on every new offer and counter through the `trades_check_open` AFTER INSERT trigger, so a counter that does not fit leaves the original open, and again on completion (`apply_trade_internal`, which moves the picks and both budgets). The trades page reads offers, activity, settings, rosters and points again on every `league-trades:` nudge (trades and free agent claims) and on focus, and `assertStillFits` checks fresh rosters before an offer, counter, competing offer or Accept is sent. Each side gives at least one Pokemon (`trades_check_open` and `apply_trade_internal`). Trades completed before 066 did not move budgets and are not corrected.
- **Atomic completion**: `respond_to_trade` (no review needed) and `approve_trade` complete the trade in their own transaction, so a trade that cannot complete is not accepted either. `TradeService.ensureCompleted` calls `execute_trade` only when the trade is not `completed` yet (a database without 066). `system_settle_due_trades` finishes trades an older version left accepted.
- **Deleting trades**: RLS allows it only while a trade is `proposed`, to the proposer or the commissioner (the `cancel_trade` rule). Accepted, in-review and finished trades stay.
- **Who is in the league**: `public.is_league_team(league, team)` reads `league_teams`. Split conferences are two leagues on one draft, so never test membership by `draft_id`: offers, trades and claims that mix conferences are refused, and the cron cancels an older accepted one with the reason.
- **Who is the commissioner** (TypeScript twin `leagueCommissionerId(settings, hostId)`, `src/lib/league-commissioner.ts`; never read `commissionerId` alone; deleting a league is for the draft host only): `public.is_league_commissioner(league, user)` = `settings.commissionerId`, else the draft host. Every trade and waiver RPC and policy in 066 uses it; never write that test again.
- **Closed trading**: trades off, a roster lock, the deadline week and the weekly lock are one rule, `leagueTradeWindow` (`trade-deadline.ts`) and its SQL twin `trade_closed_reason`. The server refuses new offers (trigger `trades_check_open`), counters and acceptances; `TradeService.assertTradingOpen` checks fresh settings before a new offer, a counter, a competing offer or an acceptance; the page disables the buttons. Declining and cancelling always work. The commissioner passes a roster lock, and the deadlines only with `adminOverrideTradeDeadline`.
- **Review** (`readTradeReview`, `reviewState`): `settings.requireCommissionerApproval` waits for the commissioner; `settings.tradeVetoHours` (0, 12, 24, 48, 72; league admin > Trades) starts a window on acceptance in which the commissioner can veto or approve early. The trade completes after it through an open trades page (`execute_trade`) or `system_settle_due_trades` (service role, run by `runLeagueUpkeep` in the draft-tick cron). Both ask the same: roster lock, trades on, approval, window, deadline, consent. `execute_trade` has no commissioner exception, because open tabs call it by themselves; the commissioner's way past those rules is `approve_trade`, which every commissioner button uses. Change `execute_trade` and `trade_is_due` (the cron's rule) together. A veto ends with the window: `approve_trade` refuses one once the trade is due (`trade_is_due`; `reviewState` = `due` in the UI, where `TradeReviewStatus`, shared by the trades page and league admin, hides Veto), also while a roster lock holds the trade. With `requireCommissionerApproval`, and for an acceptance from before 066 that is late or of unknown origin, the commissioner decides without a time limit. A trade that no longer fits is cancelled with the reason in `commissioner_notes`. Acceptance saves the review in `trades.veto_ends_at` (the window's end; `infinity` = approval required), and `approve_trade`, `execute_trade`, the cron and `reviewState` read that, never the current settings: a later change neither reopens nor cuts short a review, and a trade accepted in time still completes after the deadline. NULL = accepted before 066: the current settings decide, and a late one waits for the commissioner.
- **Settings gate** (`MoveReviewSettings.tsx`, tests `tests/components/move-review-settings.test.tsx`): veto windows and weekly waivers can be turned on only when the `league_moves_ready` RPC answers; otherwise the page says the database update (066) is missing. Turning them off and `requireCommissionerApproval` always work.
- **Buttons**: Accept and Approve are filled; Decline and Veto are `outline`, never `destructive` (`tests/pass-b-patterns.test.ts`).
- **History**: `TradeTimeline` on the trades page, `LeagueTradeHistory` on the league hub (latest five by completion, else answer, else offer date; test `tests/components/trade-history.test.tsx`).
- **Weekly waivers** (`src/lib/waiver-rules.ts`): on when `settings.waiverPriority` is `inverse_standings`, at `waiverRunDay` / `waiverRunTime` in the league's time zone (default Wednesday 09:00; a time skipped by a clock change runs after the jump, `localToUtc` in `draft-clock.ts`, the one wall-clock-to-instant function). Claims then queue (`WaiverService.queueClaim`, at most 10 per team and one per Pokemon; the `waiver_claims_limit` trigger enforces both under a team lock, so change `MAX_PENDING_CLAIMS` together with it) and `run_waiver_claims` (cron, or the commissioner's "Run waivers now") processes them in this league's standings upside down, `settings.standingsTiebreak` included, with teams level on everything also reversed (record order: name Z to A, `compareTeams`, lower case by code point; default order: the table's `rank`); every team's first claim before any second. The order has one source, the `waiver_priority_order` RPC (`WaiverService.getClaimOrder`); the page prints the rule with `waiverOrderRule(tiebreak)`. The migration test checks it against `rankStandings`, so change them together. `process_waiver_claim` refuses an instant claim in that mode. Otherwise claims are first come, first served. The cron gets the leagues to run from `system_waiver_leagues`, page by page. `pendingBudget` refunds a dropped Pokemon once: a later claim with the same drop is a backup (`insteadOf`), shown as "Backup for claim N". Its points come from replaying the earlier claims without any on that drop, because a claim in between may go through once the first one fails.
- **Pick order**: a claim locks its draft row before it reads the last `pick_order`, so claims by different teams never share one. There is no unique index on it, because imported rosters may already share values.
- **Claims off** (`settings.enableWaivers: false`): refused by `process_waiver_claim`, the `waiver_claims` insert policy and `WaiverService`; the page says so and hides the order.
- **Custom pools**: an id, a name and a price must belong together. Custom formats are priced by name, so `resolve_draft_pick_rule` (066) refuses a name that is not the one `pokemon_catalogue` has for the id. Coach picks, queue picks, auction nominations and claims all go through it. draft-tick also takes a queued Pokemon's name from the server catalogue by its id, never from the queue row. Adding species or forms to `public/data` means adding them there in a new migration (the migration test compares the two).
- **Claim prices**: a claim costs what the draft itself stores (`pokemon_tiers`, or the custom format), never the cost the client sends; `p_pokemon_cost` is ignored and the "Cost N" in a queued claim's notes is display only. `/api/draft/create` has saved prices for built-in formats since 2026-10-10. An older draft gets the same rows from the server before its first claim: `ensureDraftPrices` (`src/lib/draft-prices.ts`, service role) uses `getServerFormatPool` and, with separate forme pricing, `applyServerFormePricing`, keeps only Pokemon in a nonempty `settings.allowedPokemonIds` (`savedAllowlist` in `waiver-rules.ts`; the page filters its list the same way and the claim SQL refuses the rest), and saves everything with `system_save_draft_prices` (066): one transaction under the draft lock that writes the prices, the forme groups when the draft stored none, and `is_legal = false` for the siblings of drafted formes. Without 066 it saves the groups first, then the prices. It runs through `POST /api/draft/[id]/prices` (no body; team owner, host or commissioner), which `WaiverService.getDraftPrices` calls when no rows exist (page load, instant claim, queueing, "Run waivers now"), and in `league-upkeep.ts` before the weekly run. The page shows the saved prices, not the format's current ones. Only when the format has no price list (unknown or missing format id), or none of the allowed Pokemon is on it, does the page show "Free agent claims are unavailable" with the reason and disable claiming; a Pokemon without a price in a priced draft is disabled alone. A check that fails for now disables nothing and is made again on submit. Tests: `tests/draft-prices.test.ts`, `tests/api/draft-prices-route.test.ts`.
- **Own drop**: a claim cannot take back the Pokemon it drops (`canDrop` in `waiver-rules.ts`, and the RPC), or an auction winner would get back what they paid above the list price.
- **Formes in free agency**: the page uses the draft room's `useFormePricedPool`, so separately priced formes are listed at their own price and the other formes of a drafted Pokemon are hidden while `exclusive` is on. That includes your own: you cannot swap one forme for another of the same species in one claim (the server refuses it too).
- **Free agents page**: `loadData(true)` reads everything again on focus and after a claim, without a loader; an older answer never replaces a newer one.
- **Claim privacy** (RLS in 066): a pending claim is readable by its own team and the commissioner (the draft host when the league names none); processed claims by the whole league. Owners can delete pending claims only, because a completed one counts towards the season's allowance.
- **Known limits**: before 066 is applied, league members can read each other's pending claims (the UI hides them), claims already queued do not run, the deadlines are checked only in the app, the waiver order does not load, and trades do not move budgets.
- **Accept** asks first (AlertDialog with what you give and get), because rosters swap at once.
- **Live updates**: `runLeagueUpkeep` sends one `trade_update` nudge per changed league on both private topics (a failure is only logged). Pages listen through `useLeagueNudges` (`src/components/league/trades/`), which rejoins; never open `league-trades:` directly.
- **Dropped Pokemon** (069, `20270101120000_history_and_private_columns.sql`): a free agency drop moves KO and status rows to `dropped_pick_id` / `dropped_scorer_pick_id` and keeps the Pokemon in `dropped_picks`. Read keys with `victimKey` / `scorerKey` and names with `loadPicksById` / `loadDroppedPicks` (`src/lib/dropped-picks.ts`), never from the current roster; select `*` on `match_pokemon_kos`. KO rows come in three kinds (live KO, kill tally without a victim, faint without a scorer): print them with `KoLine` and add up `koCount`, never count rows. Team KO totals read the team saved on each KO row (`scorer_team_id`, `team_id`), so trades and drops move nothing.
- **Direct writes** (070, `20270102120000_client_write_limits.sql`): the browser never writes `spectator_events` or `custom_formats`; a league takes teams of its own draft only. A new table or text column that clients write needs a length limit in SQL, because the API rate limits do not cover Supabase.
- **Profile visibility** (071, `20270103120000_profile_visibility.sql`, not applied yet): `preferences.privacy.profileVisibility` decides who can read a `user_profiles` row and that player's rows in `user_league_history`: `public` = anyone, `league_only` = the owner and signed-in people who play in or host a draft with them (`my_draft_mates()`; spectators never count), `private` = the owner. Nothing chosen = public, an unreadable value = private (`profile_visibility()`). The rule lives in RLS only: never filter it in the app, and treat "no row" for another user as "no profile", never as an error or a made-up name. Names where somebody plays come from `participants` and `teams` and stay. Read the own setting with `readProfileVisibility()` (`src/lib/my-profile.ts`; null = not applied, so Settings offers no choice) and change it with `saveProfileVisibility()`, never by writing `preferences`. `/player/[userId]` has one static, nameless, `noindex` metadata for every id, and a hidden player looks like an unknown one. Tests: `tests/migrations-profile-visibility.test.ts`, `tests/app/settings-page.test.tsx`, `tests/app/player-private-leagues.test.tsx`.
- **Private columns** (069): never `select('*')` on `user_profiles` in the browser; name the public columns, and use `readMyProfile()` for the own row (an error is never "no profile yet"). Private custom formats are readable only by their creator and people who can view a draft using them.

### Trades: weekly lock and effect

`src/lib/trade-deadline.ts` (tests `tests/trade-deadline.test.ts`): the weekly lock (all of Sunday) runs in the league's time zone, `leagueTimeZone(leagueSettings, draftSettings)` = league `settings.timeZone`, else the draft's `quietHours.timeZone`, else UTC (it used to be each viewer's clock). `formatTradeDeadline` names the zone. `tradeEffectCopy` is the "Takes effect: now, once they accept[ and the commissioner approves]. Week N only labels the offer." line on the proposal form, the sent toast and next to Accept: rosters swap on the final yes even for a future week. The proposal form also shows both teams' roster points before and after. The lock is on unless `weeklyTradeDeadline` is `false`, and the server enforces it (see "Closed trading" above).

### Discord webhooks

Webhook-first MVP, no bot. Settings at `/draft/[id]/discord` (linked from the draft lobby for the host and from league admin > Settings for the commissioner), `DiscordSettingsPanel` in `src/components/discord/`.
- **Storage**: `public.discord_settings` (migration 060), keyed by `draft_id` so a host can connect before the league exists and the league inherits it. Service role only (RLS on, no grants to anon / authenticated). Webhook URLs are stored server-side in plain text (no encryption secret is configured; documented gap) and never sent to the browser: `GET` returns `maskWebhookUrl()` (`discord.com/api/webhooks/…1234/••••`).
- **Validation** (`src/lib/discord-webhook.ts`, tests `tests/discord-webhook.test.ts`): `validateDiscordWebhookUrl` accepts https only, host exactly `discord.com` / `discordapp.com`, path `/api/webhooks/<id>/<token>` (optional `thread_id`), no userinfo, ports, IP literals or escapes. `sendDiscordWebhook` never throws, sends with `redirect: 'manual'`, retries a 429 only when its `retry_after` is short (5 s cap) and a 5xx or network error a bounded number of times. Every payload sets `allowed_mentions` explicitly; during quiet hours (`quietHoursActive`, the draft-clock windows) posts go out without mentions.
- **Events**: a team joins the lobby (`lobbyJoin`, once per team, mentions the host when their Discord id is saved), on the clock (mentions the coach's saved Discord user id), each pick, trades, free agency, match results; weekly matchups and standings on demand. `src/lib/discord-dispatch.ts` (server only) claims each post (compare-and-set on `last_pick_posted` / `last_turn_posted`, `posted_keys` for others, claimed atomically by the service-role `discord_claim_post_key` RPC from migration `20261227160000`, with the old read-then-write claim as fallback until it is applied) so retries and simultaneous dispatches do not double-post. A claim that fails throws: it is never "already posted".
- **Draft results** (`draftResults` event, key `draftResults` in `posted_keys`): `postDraftResults(db, draftId)` posts one embed per team roster to the draft webhook (else the league webhook), chunked by `draftResultsPayloads` to at most 10 embeds and 6000 characters per message, results link in the first message's content (no embed `url`: Discord merges embeds that share one). Completed drafts only; posted once through the same atomic claim; a rejected post releases the claim. Triggered only from the results page launchpad via `POST /api/draft/[id]/discord { action: 'draftResults' }` (host or league commissioner); `GET` returns `draftResultsPosted`. Toggle in `DiscordSettingsPanel`. Tests: `tests/discord-draft-results.test.ts`.
- **Never blocks**: clients call `notifyDiscord(kind, id)` (`src/lib/discord-notify.ts`, keepalive fetch, errors ignored) after a pick, host skip, trade, waiver or confirmed result; `/api/discord/notify` answers 202 and works in `afterResponse()` (Next `after()`, guarded so a missing request scope or a Discord error never fails the caller). The tick and cron routes announce auto-picks and skips the same way. Not posted yet: skip / make-up and pause notices.
- **Shared limits** (073): without Upstash, rules marked `shared` in `RATE_LIMITS` count in the database through `hit_rate_limit`, and so do draft passwords (`password-attempt-limit.ts`, 10 tries a minute). Any database failure falls back to this instance's memory. Mark only rare, costly calls `shared`, never polling, autosave or ticks.
- Rate limits: `/api/replay` 30/min, `/api/discord` 120/min (`src/lib/rate-limit.ts`); both and `/api/draft/*/discord` are auth-required in the middleware.

### Team HQ, prep for any draft, league standings options

Credit line shown under Team HQ, Matchup Prep and the matchup type chart: "Inspired by TeamBirb / ScicleX's Master Prep Doc" (behaviour re-implemented; no data or art copied).
- **Team analysis logic** (`src/lib/team-analysis`, pure, tests in `tests/team-analysis.test.ts`): `sortRoster`, `averageStats`, `spendSummary` (roster-stats), `defenceMatrix(roster, abilityOverrides)` and `stabTypeCount` (matrix, built on `typeCell`), `roleCoverage` and `learnsetKey` (roles: who learns each `FLAG_CATEGORIES` move; Pokemon.name -> learnsets key), `evaluatePick` ("if I pick this": verdicts fixed/added, roles gained, points, speed rank).
- **Type cells** (`typeCell` in `src/lib/prep/type-matchups.ts`): an ability that is a Pokemon's only one is certain; otherwise every ability that changes the type is in `maybes` and the most extreme (lowest multiplier) in `maybe`, shown as `*` and counted by type only. Tooltips list all of them (`maybeText`).
- **Team HQ design system** (`src/components/team-hq/ui.tsx`): every Team HQ / Matchup Prep surface uses `HQCard` (rounded-xl border bg-card p-3 sm:p-4), `SectionHeader` (16px icon + text-sm title, muted hint, right action), `Eyebrow`, `TypeChip`, `MoveChip`, `MonChip` (20px sprite), `StatBar` (amber fill for Speed), `StatTile`, `StatusPill` / `STATUS_FILL` (green / amber / red with dark: pairs), `EmptyState`, `LoadingLine`, `ShowMoreButton` ("+N more" / "Show all N"), `multCellClass` (type-chart cell heat scale), `HQ_CHIP` / `HQ_SELECT` class strings, `APP_HEADER_PX` / `SECTION_NAV_PX` for sticky bars, and `CollapsibleBlock` (aria-expanded button, body unmounts when closed; `defaultOpenDesktop` = closed below md, open from md, hydration-safe). Do not add local copies of these (the old prep `TypePill` is gone: type labels are `TypeChip`, moves `MoveChip`). `StandingsRow` (same folder) is the league hub standings row: stacked below sm with the full team name, grid from sm.
- **Team HQ** (`src/components/draft/hq/`): `TeamHQPanel` props `teamName`, `roster` (Pokemon with `cost` = price paid), `budget` (`null` hides points, tiered drafts), `maxPicks`, `readOnly`, `notesKey`, and `teams` / `selectedTeamId` / `onSelectTeam` for its team picker (anyone can view any team). In the draft room it is the `hq` board view and `hq` phone tab (`RoomTab`). Notes are plain text plus an expected ability (feeds the matrix), private, in localStorage under `teamhq:<draftUuid>:<teamId>`, only for the viewer's own team and never with `readOnly`. `WhatIfFit` is the pick preview in `DraftConfirmationModal`. Role cards come from `roleView()` / `ROLE_COPY` (`src/lib/team-analysis/roles.ts`); `<RoleCoverage roster title compact />` renders them (one collapsed row per role; Core opens from md). Role cards are at least 18rem wide (`auto-fill` grid, one column when narrow, at most 3; `compact` = always one column), sit full width under the Defence matrix in Team HQ, split titles into a short title plus a muted subtitle (`splitRoleTitle`: "Pivoting" / "switch out after attacking"), and always show members as `MonChip`s. `TeamHQPanel` also takes `bare` (no card chrome, for a parent `HQCard`). The pool's "Learns move" filter loads movepools lazily (`usePrepData`, about 410 KB) on first focus of the box. Results page: `ResultsAnalysis` (`src/components/draft/ResultsAnalysis.tsx`) shows a read-only Team HQ for any team and a "Prep a matchup" link (league prep for a round-robin league made from the draft, else `/draft/<room>/prep?team=`).
- **Matchup Prep for any draft**: the prep body is `PrepWorkspace` (`src/components/prep/PrepWorkspace.tsx`: team pickers, pasted sets, the four tabs, localStorage state). `/league/[id]/prep` wraps it with the schedule default and offline snapshots; `/draft/[id]/prep` loads the draft like the results page (`DraftService.getDraftState` by id or room code, so RLS decides access), opponent by dropdown, honours `?team=` / `?opponent=`, stores under `prep:draft:<draftUuid>:<user>`. Both show a load error with Retry when loading fails and nothing is saved.
- **Matchup type chart** (`src/components/league/MatchupTypeChart.tsx`, above Type Coverage in `MatchupAnalysis`): the viewer's defence chart, a base Speed list, the opponent's chart; ability-aware, with W / R / Overall (verdict) per attacking type. Stacks on phones with the type column sticky.
- **Standings tiebreak** (`src/lib/league-standings.ts`): league `settings.standingsTiebreak` is `'ko_diff'` (default, server order from `recalculate_league_standings`) or `'record_game_diff_h2h'` (record, game differential, head-to-head, KO difference, name; computed client-side by `rankStandings` from `LeagueService.getStandingsMatchData`). Always read it with `readStandingsTiebreak()`; set it on the league admin page. A failed `match_games` query sets `gamesUnavailable` and the hub says standings may be estimated. `groupByDivision` splits ranked rows by `teams.division_name` (sorted by name, unassigned last; null when no team has a division).
- **Fixed schedule import** (`src/lib/league-schedule-import.ts`, pure): `parseScheduleImport` accepts `week,home,away[,YYYY-MM-DD]` lines and the sheet layout (`Week N` line, then `Home v Away`), comma / semicolon / tab, teams by name or abbreviation; dates must be real calendar dates (`isValidIsoDate`). Used by `CreateLeagueModal` (single league only) and league admin. `planScheduleReplacement` replaces unplayed matches only: completed and in-progress matches are never deleted, and a fixture that moves a played team into another pairing that week is an error.

### Custom Hooks

**Draft Hooks:**
- `useTurnNotifications` - Turn change alerts

**Pokémon Hooks:**
- `usePokemon` - Fetch/cache Pokémon data
- `useEnhancedPokemonCache` - Advanced caching with prefetch
- `usePokemonImage` - Image loading with fallbacks

**Validation Hooks:**
- `useBudgetValidation` - Team budget checks
- `useDragAndDrop` - Wishlist reordering with touch support

## Performance Optimization Guidelines

### 1. Component Rendering

**Use React.memo for expensive components:**
```typescript
// ✅ Memoize components that receive complex props
export const PokemonCard = React.memo(({ pokemon, onSelect }: Props) => {
  // ...
}, (prev, next) => prev.pokemon.id === next.pokemon.id)
```

**Avoid inline functions in render:**
```typescript
// ❌ Bad: Creates new function on every render
<Button onClick={() => handleClick(id)}>Click</Button>

// ✅ Good: Use useCallback
const handleButtonClick = useCallback(() => handleClick(id), [id])
<Button onClick={handleButtonClick}>Click</Button>
```

### 2. State Management

**Subscribe to specific store slices:**
```typescript
// ❌ Bad: Re-renders on any state change
const { draft, teams, participants } = useDraftStore()

// ✅ Good: Subscribe only to what you need
const draft = useDraftStore(state => state.draft)
const currentTeam = useDraftStore(selectCurrentTeam)
```

**Batch state updates:**
```typescript
// ❌ Bad: Multiple re-renders
setDraft(newDraft)
setTeams(newTeams)
setParticipants(newParticipants)

// ✅ Good: Single update
useDraftStore.setState({
  draft: newDraft,
  teams: newTeams,
  participants: newParticipants
})
```

### 3. Data Fetching

**Use TanStack Query for server state:**
```typescript
// ✅ Automatic caching, deduplication, background refetch
const { data, isLoading } = useQuery({
  queryKey: ['pokemon', id],
  queryFn: () => fetchPokemon(id),
  staleTime: 5 * 60 * 1000, // 5 minutes
  gcTime: 10 * 60 * 1000,   // 10 minutes
})
```

**Prefetch data predictively:**
```typescript
// ✅ Prefetch on hover for instant navigation
const handleMouseEnter = () => {
  queryClient.prefetchQuery({
    queryKey: ['pokemon', nextId],
    queryFn: () => fetchPokemon(nextId)
  })
}
```

### 4. Real-Time Subscriptions

**Clean up subscriptions properly:**
```typescript
useEffect(() => {
  const subscription = supabase
    .channel(`draft:${draftId}`)
    .on('postgres_changes', {
      event: 'UPDATE',
      schema: 'public',
      table: 'drafts'
    }, handleUpdate)
    .subscribe()

  // ✅ Always clean up
  return () => {
    subscription.unsubscribe()
  }
}, [draftId])
```

**Throttle high-frequency updates:**
```typescript
// ✅ Use throttle for rapid updates like bidding
const throttledUpdate = useCallback(
  throttle((data) => updateState(data), 100),
  []
)
```

### 5. Image Loading

**Use progressive image loading:**
```typescript
// ✅ Show low-res sprite first, then high-res artwork
const { imageUrl, isLoading } = usePokemonImage(pokemon.id, {
  preferArtwork: true,
  fallbackToSprite: true
})
```

**Lazy load images outside viewport:**
```typescript
// ✅ Use native loading="lazy"
<img src={imageUrl} loading="lazy" alt={pokemon.name} />
```

### 6. List Virtualization

**Always virtualize long lists (>50 items):**
```typescript
// ✅ Use @tanstack/react-virtual
import { useVirtualizer } from '@tanstack/react-virtual'

const virtualizer = useVirtualizer({
  count: items.length,
  getScrollElement: () => parentRef.current,
  estimateSize: () => 120,
  overscan: 5
})
```

### 7. Code Splitting

**Dynamic imports for heavy features:**
```typescript
// ✅ Lazy load heavy draft UI (reduces initial bundle)
const AuctionBiddingInterface = dynamic(() =>
  import('@/components/draft/AuctionBiddingInterface'),
  { ssr: false }
)
```

### 8. Bundle Size

**Current bundle analysis shows:**
- Main bundle: ~200KB gzipped
- Largest dependencies: Supabase (~80KB), Radix UI (~40KB), Framer Motion (~30KB)

**Optimization opportunities:**
- Consider replacing Framer Motion with CSS animations for simple transitions
- Use Radix UI's per-component imports instead of full package
- Implement route-based code splitting for admin features

## Important Implementation Patterns

### TypeScript Path Aliases

Always use `@/` for imports:
```typescript
import { useDraftStore } from '@/stores/draftStore'
import { DraftService } from '@/lib/draft-service'
import { Pokemon } from '@/types'
```

### Supabase Query Pattern

```typescript
// ✅ Always check if Supabase is configured
if (!supabase) {
  throw new Error('Supabase not available')
}

// ✅ Use single() for expected single results
const { data, error } = await supabase
  .from('drafts')
  .select('*')
  .eq('id', draftId)
  .single()

// ✅ Handle errors explicitly
if (error) {
  console.error('Database error:', error)
  throw new Error(`Failed to fetch draft: ${error.message}`)
}
```

### Optimistic Updates Pattern

```typescript
import { makePick } from '@/lib/draft-picks-service'

// 1. Update local state immediately (display only)
useDraftStore.getState().addPick(teamId, optimisticPick)

try {
  // 2. Server-authoritative pick: make_draft_pick RPC checks turn, budget,
  //    tier caps and uniqueness, and prices built-in formats from pokemon_tiers
  await makePick(draftId, userId, pokemonId, pokemonName, displayedCost)
} catch (error) {
  // 3. Revert on error; realtime then delivers the real row
  useDraftStore.getState().removePick(optimisticPick.id)
  toast.error('Failed to make pick')
}
```

### Snake Draft Turn Logic

```typescript
// ✅ Current team is DERIVED, not stored
const selectCurrentTeam = (state: DraftState) => {
  if (!state.draft || !state.teams.length) return null
  const turn = state.draft.currentTurn - 1 // Convert to 0-indexed
  const round = Math.floor(turn / state.teams.length)
  const isEvenRound = round % 2 === 0
  const posInRound = turn % state.teams.length
  const teamIndex = isEvenRound ? posInRound : state.teams.length - 1 - posInRound
  return state.teams[teamIndex] || null
}

// ❌ Don't store currentTeam in database
// ✅ Always derive from currentTurn + draftOrder
```

### Format Legality Checks

```typescript
import { createFormatRulesEngine } from '@/domain/rules'

// ✅ Create rules engine from format config
const rulesEngine = createFormatRulesEngine(formatConfig)

// ✅ Check legality before allowing pick
const isLegal = rulesEngine.isPokemonLegal(pokemon)
if (!isLegal) {
  toast.error(`${pokemon.name} is not legal in this format`)
  return
}

// ✅ Get cost for budget validation
const cost = rulesEngine.getPokemonCost(pokemon)
```

### Guest User Pattern (current — cookie-based)

```typescript
// ✅ The authoritative guest id is an httpOnly cookie issued server-side.
//    Do NOT mint the id on the client and trust it — that was the old model.
const res = await fetch('/api/guest/session') // returns Clerk userId if signed in,
                                              // else sets a guest-{uuid} httpOnly cookie
// localStorage (src/lib/user-session.ts) holds only display data, never the id of record.
```

> Historical: earlier this app generated `guest-{timestamp}-{random}` in the
> browser and stored it in `localStorage.guestUserId`. That is gone — server
> RLS/RPCs no longer trust a client-supplied id.

## Critical Rules & Constraints

### VGC 2024 Regulation H

- **ALL legendaries banned** (including Treasures of Ruin, Loyal Three, Ogerpon)
- **ALL mythicals banned** (Pecharunt, etc.)
- **ALL paradox Pokémon banned** (Great Tusk, Iron Valiant, Walking Wake, etc.)
- **Only Paldea/Kitakami/Blueberry dex Pokémon allowed**
- Ban list in [src/lib/formats.ts](src/lib/formats.ts) must match official VGC rules

**Testing format rules:**
```bash
npm test tests/format-reg-h.test.ts
```

### Draft State Consistency

- `draft.currentTurn` is **1-indexed** (first pick = turn 1)
- Snake order alternates each round
- **Never skip turns** - increment by 1 only
- Auction has no `currentTurn` - uses auction table state
- `draftOrder` array is derived from `teams.draftOrder` (sorted)

### Budget System

- **Configurable budget per team** (presets 50-500, custom 10-5000, default: 100)
- Pokémon costs based on BST (Base Stat Total) or custom format overrides
- **Must validate** `budgetRemaining >= cost` before pick
- Budget validation occurs in `makePick()` - throws error if insufficient
- Snake draft: deduct cost immediately when pick is made
- Auction: deduct from winner's team on auction completion
- Budget updates are atomic (using SQL expressions in database)
- Host can adjust budgets during draft (admin feature)

**Budget per Team Configuration:**
- Set during draft creation in [src/app/create-draft/CreateDraftForm.tsx](src/app/create-draft/CreateDraftForm.tsx)
- Presets: 50, 75, 100, 120, 150, 200, 300, 500 points; custom input accepts 10-5000
- Stored in `drafts.budget_per_team` column
- Each team starts with `budget_remaining = budget_per_team`

### Pokémon Count Limits

- **Configurable Pokémon per team** (3-15, default: 6)
- Minimum 6 for snake drafts (points-based gameplay)
- Validation in `makePick()` checks `currentPickCount < maxPokemonPerTeam`
- Draft completes when all teams reach their Pokémon limit OR run out of budget
- Pick count tracked per team in `picks` table

### Real-Time Sync

- Subscribe to all relevant tables in draft view
- Handle stale data: `last_seen` timestamp for participant detection
- Clean up subscriptions in `useEffect` cleanup functions
- Use `created_at` for conflict resolution (last-write-wins)

## Common Development Tasks

### Adding a New Format

1. Create JSON in `data/formats/{format-name}.json`
   ```json
   {
     "id": "custom-format",
     "name": "Custom Format",
     "explicitBans": [150, 151, 249, 250],
     "bannedCategories": ["legendary", "mythical"],
     "allowedPokedexNumbers": [1, 2, 3, ...],
     "costConfig": {
       "type": "bst",
       "minCost": 1,
       "maxCost": 15
     }
   }
   ```

2. Run `npm run build:formats` to compile
3. Add format to `POKEMON_FORMATS` array in [src/lib/formats.ts](src/lib/formats.ts)
4. Test with `npm test tests/format-{name}.test.ts`

### Debugging Real-Time Issues

1. **Check Supabase RLS policies** - Verify policies allow reads/writes for your user
   ```sql
   -- View policies for a table
   SELECT * FROM pg_policies WHERE tablename = 'drafts';
   ```

2. **Verify subscription setup** in the realtime hooks (`useDraftActions`, `useDraftAuction`, `useWishlistSync`)
   ```typescript
   console.log('Subscription status:', subscription.state)
   ```

3. **Check browser console** for WebSocket errors
   - Network tab → WS → Look for connection drops
   - Console → Filter by "realtime"

4. **Validate draft_id** matches across tables
   ```typescript
   console.log('Draft ID:', draft.id)
   console.log('Team draft_id:', teams[0].draftId)
   ```

### Testing Format Rules

```typescript
// tests/format-reg-h.test.ts
import { describe, it, expect } from 'vitest'
import { createFormatRulesEngine } from '@/domain/rules'
import { VGC_REG_H_FORMAT } from '@/lib/formats'

describe('VGC Reg H Format', () => {
  const engine = createFormatRulesEngine(VGC_REG_H_FORMAT)

  it('should ban Koraidon', () => {
    expect(engine.isPokemonLegal({ id: 1007 })).toBe(false)
  })

  it('should allow Tinkaton', () => {
    expect(engine.isPokemonLegal({ id: 959 })).toBe(true)
  })
})
```

### Performance Optimization Workflow

1. **Identify bottleneck** with React DevTools Profiler
2. **Check bundle size** with `npm run build` → Look at route sizes
3. **Analyze re-renders** - Add console.log in component body
4. **Fix patterns:**
   - Move inline functions to useCallback
   - Memoize expensive computations with useMemo
   - Split components if re-rendering unnecessarily
   - Add React.memo with custom comparison
5. **Verify improvement** - Re-profile and compare

### Adding a New Component

**Template for performance-optimized component:**
```typescript
'use client'

import { memo, useCallback, useMemo } from 'react'
import { useDraftStore } from '@/stores/draftStore'

interface Props {
  pokemonId: string
  onSelect: (id: string) => void
}

export const OptimizedComponent = memo<Props>(({ pokemonId, onSelect }) => {
  // ✅ Subscribe to specific slice
  const pokemon = useDraftStore(state =>
    state.availablePokemon.find(p => p.id === pokemonId)
  )

  // ✅ Memoize expensive computation
  const stats = useMemo(() =>
    calculateStats(pokemon),
    [pokemon]
  )

  // ✅ Memoize callbacks
  const handleClick = useCallback(() =>
    onSelect(pokemonId),
    [pokemonId, onSelect]
  )

  return (
    <div onClick={handleClick}>
      {pokemon?.name} - {stats.total}
    </div>
  )
}, (prev, next) => prev.pokemonId === next.pokemonId)
```

### Draft Activity Sidebar Pattern

**Component**: [src/components/draft/DraftActivitySidebar.tsx](src/components/draft/DraftActivitySidebar.tsx)

The draft activity sidebar is a toggleable component that displays real-time draft pick history with filtering and statistics.

**Key Features:**
- Slide-in animation from right with backdrop overlay
- Three filter modes: All Picks, My Team, Opponents
- Pokemon sprite images with type badges
- Relative timestamps ("Just now", "5m ago")
- Activity statistics (total picks, current round, your picks)
- Empty state with helpful messaging

**Implementation Pattern:**
```typescript
// 1. Add state for sidebar visibility
const [isActivitySidebarOpen, setIsActivitySidebarOpen] = useState(false)

// 2. Transform draft data to activity format with useMemo
const sidebarActivities = useMemo(() => {
  if (!draftState?.teams || !pokemon) return []

  const activities: Array<{
    id: string
    teamId: string
    teamName: string
    userName: string
    pokemonId: string
    pokemonName: string
    pickNumber: number
    round: number
    timestamp: number
  }> = []

  let totalPickNumber = 0

  draftState.teams.forEach(team => {
    team.picks.forEach((pokemonId, index) => {
      totalPickNumber++
      const pokemonData = pokemon.find(p => p.id === pokemonId)
      if (pokemonData) {
        const round = Math.floor(index / draftState.teams.length) + 1
        activities.push({
          id: `${team.id}-pick-${index}`,
          teamId: team.id,
          teamName: team.name,
          userName: team.userName,
          pokemonId,
          pokemonName: pokemonData.name,
          pickNumber: totalPickNumber,
          round,
          timestamp: Date.now() - (totalPickNumber - 1) * 30000
        })
      }
    })
  })

  return activities.sort((a, b) => b.timestamp - a.timestamp)
}, [draftState?.teams, pokemon])

// 3. Add toggle button with badge
<Button
  variant="outline"
  size="sm"
  onClick={() => setIsActivitySidebarOpen(true)}
  className="relative"
>
  <History className="h-4 w-4 mr-1" />
  Activity
  {totalPicks > 0 && (
    <Badge variant="default" className="ml-2">
      {totalPicks}
    </Badge>
  )}
</Button>

// 4. Render sidebar with transformed data
<DraftActivitySidebar
  isOpen={isActivitySidebarOpen}
  onClose={() => setIsActivitySidebarOpen(false)}
  activities={sidebarActivities}
  pokemon={pokemon || []}
  currentUserTeamId={draftState.userTeamId}
/>
```

**Performance Considerations:**
- Use `useMemo` for activity data transformation (prevents recalculation on every render)
- Dynamic import for code splitting (reduces initial bundle size)
- Efficient filtering with array methods
- ScrollArea component for handling large activity lists

**UX Best Practices:**
- Only show during active draft (`status === 'drafting'`)
- Badge shows total pick count for quick reference
- Mobile-responsive (full width on small screens, 384px on desktop)
- Backdrop click closes sidebar on mobile
- Empty state guides users when no picks exist

## Environment Setup

Required `.env.local` variables (names only; copy `.env.example`):
```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=          # server routes only, never in browser code
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
CRON_SECRET=                        # /api/cron/draft-tick
NEXT_PUBLIC_SITE_URL=

# Optional: Sentry (error tracking)
NEXT_PUBLIC_SENTRY_DSN=
```

Schema: `supabase/migrations/` is the only source of truth. Never paste a schema file into the SQL editor; follow [docs/MIGRATIONS.md](docs/MIGRATIONS.md).

## Troubleshooting

### Build Errors

**Type error: Property does not exist**
- Run `npm run build` to see all type errors
- Check that Database types are up to date with schema
- Regenerate types: `npx supabase gen types typescript --project-id <project-id>`

**Module not found**
- Verify path alias (`@/`) is used correctly
- Check `tsconfig.json` paths configuration
- Restart TypeScript server in VSCode

### Runtime Errors

**Supabase not available**
- Check `.env.local` has correct NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY
- Verify Supabase project is not paused
- Check browser console for CORS errors

**WebSocket connection failed**
- Verify Supabase Realtime is enabled in project settings
- Check RLS policies allow the operation
- Look for network issues (firewall, VPN)

**Infinite re-renders**
- Check for inline object/array creation in render
- Verify useEffect dependencies are stable
- Look for state updates during render

### Performance Issues

**Slow initial load**
- Check Network tab for large bundle sizes
- Look for unoptimized images (convert to WebP)
- Enable compression in next.config.ts

**Laggy interactions**
- Profile with React DevTools
- Check for expensive re-renders
- Verify virtualization is enabled for long lists

**Memory leaks**
- Check for unclean subscriptions (missing cleanup)
- Look for accumulating event listeners
- Use Chrome Memory Profiler to find leaks

## Best Practices Summary

### Do's ✅
- Use memoized selectors from draftStore
- Clean up subscriptions in useEffect
- Validate format legality before picks
- Use optimistic updates for user actions
- Virtualize lists over 50 items
- Lazy load images outside viewport
- Handle Supabase errors explicitly
- Use TypeScript strict mode
- Write tests for format rules
- Use path aliases (`@/`)

### Don'ts ❌
- Don't mutate Zustand state directly
- Don't store derived data (like currentTeam)
- Don't skip turn validation
- Don't create inline functions in render
- Don't subscribe to entire store
- Don't render 1000+ items without virtualization
- Don't forget subscription cleanup
- Don't use `any` type (use proper types)
- Don't skip error handling
- Don't hardcode costs (use format config)

## Additional Resources

- [Next.js 15 Docs](https://nextjs.org/docs)
- [Zustand Guide](https://github.com/pmndrs/zustand)
- [Supabase Realtime](https://supabase.com/docs/guides/realtime)
- [TanStack Query](https://tanstack.com/query/latest)
- [React Performance](https://react.dev/learn/render-and-commit)
- [PokeAPI](https://pokeapi.co/)

## Agent skills

### Issue tracker

Issues are tracked in this repo's GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
