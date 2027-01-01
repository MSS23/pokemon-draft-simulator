# Local multi-player draft e2e

Runs real drafts with 2 to 8 signed-in players against a local Supabase stack. Production data is never touched.

- **Database:** local Supabase in Docker (`supabase start`). It applies every file in `supabase/migrations/` and then `supabase/seed.sql`.
- **Auth:** the Clerk development instance of "VGC Draft " (`pk_test_` / `sk_test_`). `supabase/config.toml` registers it as the Clerk third-party provider. It has the `supabase-authenticated` JWT template.
- **Players:** Clerk dev users `e2e_p1` to `e2e_p8`, plus `e2e_dev`. They have no password. The spec signs each one in with a single-use sign-in token, which it mints with the dev secret key.

The live database is stricter than the migrations (see the memory notes in CLAUDE.md and docs/MIGRATIONS.md). A bug that depends on live-only policies will not show up here.

## One-time setup

1. Start Docker Desktop.
2. Pull the dev Clerk keys into `.env.local`:
   `clerk env pull --app app_3BoqzstqUBuSEbjrKAFkv0Ek4tg --instance dev --file .env.local`
3. Start Supabase: `npx supabase@latest start`. It prints the local URL and keys.
4. Add these lines to `.env.local`. The anon and service-role keys come from step 3. They are the standard local demo keys, not secrets.

   ```env
   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY from supabase start>
   SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY from supabase start>
   NEXT_PUBLIC_SITE_URL=http://localhost:3000
   NEXT_PUBLIC_CLERK_AUTHORIZED_PARTIES=http://localhost:3000
   NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
   NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
   CRON_SECRET=local-dev-cron
   ```

   You need `NEXT_PUBLIC_CLERK_AUTHORIZED_PARTIES`. A production build trusts only `https://draftpokemon.com` without it, and every server route then sees the player as signed out.
5. If a dev user is missing, create it. Run this once per number from 1 to 8:
   `curl https://api.clerk.com/v1/users -H "Authorization: Bearer $CLERK_SECRET_KEY" -H "Content-Type: application/json" -d '{"username":"e2e_p1","email_address":["e2e-p1+clerk_test@draftpokemon.com"],"skip_password_requirement":true}'`

## Run

On Windows, `npm install` scripts break on the `&` in the repo path. Use `npm ci --ignore-scripts`. Call `next` and Playwright through `node` directly:

```bash
node node_modules/next/dist/bin/next build   # NEXT_PUBLIC_* values are baked in here
export E2E_CLERK_SECRET_KEY=$(grep CLERK_SECRET_KEY .env.local | cut -d= -f2-)
E2E_PLAYERS=8 node node_modules/@playwright/test/cli.js test e2e/multi-player-draft.spec.ts
```

Playwright starts `next start` itself, or reuses a server that is already on port 3000. If a run fails with `net::ERR_CONNECTION_REFUSED`, start `node node_modules/next/dist/bin/next start -p 3000` yourself, wait for `/api/health`, and run again.

**Port 3000 taken by another project?** The signed-in spec only works on an origin listed in `NEXT_PUBLIC_CLERK_AUTHORIZED_PARTIES`, which is read at build time. Build and run on a free port instead: set `NEXT_PUBLIC_CLERK_AUTHORIZED_PARTIES=http://localhost:3210` and `NEXT_PUBLIC_SITE_URL=http://localhost:3210` in the shell, run `next build`, `next start -p 3210`, then the spec with `E2E_BASE_URL=http://localhost:3210`.

The spec prints `[errors] none` when no player's page logged a console error or got an HTTP 4xx/5xx.

The spec also checks two recovery paths: after pick 2 the host undoes it and every screen must show only that player on the clock; after pick 4 one player reloads the page and the draft must still finish for everyone.

| Variable | Default | Meaning |
|---|---|---|
| `E2E_PLAYERS` | 4 | Players, 2 to 8 |
| `E2E_PICKS` | 6 | Pokemon per team |
| `E2E_CLERK_SECRET_KEY` | none | Dev Clerk secret. The spec refuses any key that is not `sk_test_`. |

The spec creates a private points draft (`vgc-reg-mc`, budget 100). Players join through `/join-draft`. Every turn is picked by whoever is on the clock, with the cheapest legal card. The spec checks that exactly one player is on the clock at each turn and that every player sees "Draft Complete". It prints pick lag, measured as the time until the next seat's pick feed shows the pick. At the end the host deletes the draft.

The pool grid virtualizes above 100 cards, so only mounted cards are in the DOM. The shared helper turns on "Hide drafted" and sorts "Cost (Low-High)" before it looks for a card. Without that, cheap cards stay unmounted and the spec wrongly reports "no affordable card".

## Other signed-in specs

Both use the same accounts and `E2E_CLERK_SECRET_KEY`, sign in through `signInPlayers()` in `e2e/helpers.ts`, and print the same `[errors]` line.

- `e2e/auction-draft.spec.ts`: 2 or 3 players (`E2E_PLAYERS`, default 2; `E2E_PICKS`, default 2) play an auction draft. The team on the clock nominates the cheapest Pokemon with a 30 s clock, the next team with a free slot bids 1 more, and the clock runs out. Each screen must then show the winner's budget (board "Teams" view) and the Pokemon in the pick feed. About 2.5 minutes for 2 players. About 4 minutes for 3 players. In auction 1 a player who did not nominate reloads while the lot is live; within 15 s that screen must show the same lot and bid as the others and a time left within 2 s of theirs. In a later auction (the third with 2 players, the second with 3) a different player, who is not the bidder, is offline across the bid: `context.setOffline` plus closing its Realtime WebSockets through `page.routeWebSocket`, because `setOffline` alone leaves an open socket delivering. The spec checks the bid did not reach that screen, brings it back after 4 s and it must show the bid within 15 s; the budget and pick feed checks after the auction then cover that screen too. The spec fails on any console error, page error or HTTP 400+ (`[errors] none`). The only errors dropped are the offline player's own console errors from the offline window that match one of three patterns (`OFFLINE_NOISE` in the spec): the browser's `net::ERR_INTERNET_DISCONNECTED`, the app's log of a `TypeError: Failed to fetch`, and `useWishlistSync`'s "Wishlist subscription error". Each is printed as `[offline] excluded <n> x <pattern>`. This check found a real bug (fixed 2026-12-11): a rejoin of the `auction-live` channel that failed while offline was never retried, so the bid never showed. The 3-player run used to fail near the end (fixed 2026-12-11): about 150 s into a room Realtime closed every channel ("Token has expired", see `e2e/realtime-token.spec.ts` below) and the next nomination never reached that page.
- `e2e/tournament.spec.ts`: 4 players play a best-of-1 knockout. The host creates it on `/create-tournament`, the others join on `/join-tournament`, and the host records results with "Record Result". A match the host plays in needs the opponent to submit the same result ("View Matchup" > "Record Match Result"). The spec checks the bracket and champion reach every open page without a reload. It leaves the tournament in the local database (there is no delete control).

## Kept check: Realtime token (`e2e/realtime-token.spec.ts`)

```bash
node node_modules/@playwright/test/cli.js test e2e/realtime-token.spec.ts   # about 3.5 min
```

Expected summary line: `[realtime] closes=0 expired=0 waited=151s`.

2 players sit in an auction room, which joins every private topic (`draft:`, `chat:`, `auction-live:`, `wishlist_`, and `ping:` on the guest). The spec reads every WebSocket frame on both pages. It takes the token lifetime from the join payload (`exp - iat`, 60 s on the dev instance; tokens are decoded, never printed), waits 2.5 lifetimes and fails when the server closed a topic the page had not left, when a "Token has expired" message arrived, or when a new token was not sent at least twice per page before the old one ran out. The `[refresh]` lines give the seconds the old token had left each time (12 with the fix; 10, 3, -1 before it). Then one player nominates, the other bids, and the sold Pokemon must be in both pick feeds, delivered as a Realtime `picks` event, with no reload. A lifetime above 144 s does not fit the 8-minute limit; the spec then fails and says so.

## Kept checks: route sweep, pool images, make-up round

Each is one command (Git Bash, app already built and running, here on port 3210). Each prints a short last line.

```bash
export E2E_BASE_URL=http://localhost:3210
export E2E_CLERK_SECRET_KEY=$(grep '^CLERK_SECRET_KEY' .env.local | tail -1 | cut -d= -f2- | tr -d '"\r')
node node_modules/@playwright/test/cli.js test e2e/route-sweep.spec.ts    # about 1.5 min
node node_modules/@playwright/test/cli.js test e2e/pool-images.spec.ts    # about 45 s, no sign-in
node node_modules/@playwright/test/cli.js test e2e/makeup-round.spec.ts   # about 2 min (E2E_PLAYERS=3: about 3 min)
```

### `e2e/route-sweep.spec.ts`

Expected last line: `[sweep] routes=41 views=164 findings=0 contrast_resolved=<n> contrast_unresolved=<n>` (last run, before `/start-league` and the seven demo league routes were added: 33 routes, 9204 resolved, 18 unresolved). The spec fails when `findings` is not 0 and prints one `[finding] <route> <what> [<views>]` line for each.

Signed in as `e2e_p1`, it loads 29 fixed routes plus 12 looked up in the local database at run time (through the local REST API with the service key in `.env.local`; any non-local Supabase URL is refused): the league `E2E_LEAGUE_ID` (default `6c71ddc9-913c-449a-8fbb-6a5e61a78d51`, else the newest non-knockout league) with its seven sub-pages and one matchup, the newest tournament `e2e_p1` hosts and one of its matches, and one completed draft's results. A missing row prints `[skip] ...` and the route count drops. Each route is loaded at 375x812 and 1440x900, in light and in dark mode (`localStorage['pokemon-draft-theme']` plus the browser colour scheme; the spec checks the `dark` class on `<html>`). That is four browser contexts running at once.

A finding is any of: console error, page error, response with status 400 or above, failed request, horizontal overflow (`scrollWidth - innerWidth > 1`), image with `complete && naturalWidth === 0`, visible button or link with no accessible name, visible text containing `undefined`, `NaN` or `[object Object]`, and in dark mode visible text below 3:1 contrast.

Not counted, and printed as `[ignored] <n> x <reason>`. All three need `net::ERR_ABORTED`; a refused, reset or timed-out request is always a finding:

1. Next.js RSC fetches (`_rsc=` in the query). The router cancels prefetches when a link leaves the viewport.
2. Requests to Clerk hosts (`*.clerk.accounts.dev`, `*.clerk.com`). clerk-js cancels its own token and avatar requests when it re-syncs. None was seen in the last run; the rule is there for that case only.
3. `HEAD` requests whose response had already arrived with a status below 400. Chromium reports every PostgREST count query (`head: true`) as aborted after it has delivered the 200 and `Content-Range` to the page.

Console messages that start with `Failed to load resource:` are not listed a second time: the same response or failed request is already a finding with its URL.

**Dead controls.** An enabled button fails when neither it nor an ancestor has a React `onClick` / `onPointerDown` / `onMouseDown` / `onKeyDown` / `onSelect` handler, unless it submits a form or sits inside a link, label or summary. A link fails when its `href` is empty or `#` and nothing handles the click.

**Dark-mode contrast.** The spec walks the page one screen at a time. For each text node on screen it reads the computed colour and resolves the background from the paint stack under the text (`document.elementsFromPoint`). Semi-transparent colours are blended ("over") down to the first opaque layer. A gradient is reduced to its colour stops, and the text must reach 3:1 against the darkest, the lightest and the most transparent stop. An ancestor's `opacity` fades the text and everything inside that ancestor towards what is behind it. Gradient-clipped text is judged by its gradient stops as the ink. A blur-only `backdrop-filter` (the sticky header, glass cards) is judged by the flat colours behind it; the `[contrast] <n> of the resolved text nodes are on a blurred backdrop` line counts those, and the result is wrong if a picture scrolls under the blur. Still unresolved, and printed as `[unresolved] <n> x <reason>`: text with an image, svg or canvas behind it, and filters other than blur. Disabled controls and text that is covered or scrolled out inside an inner scroll area are not checked. Before this resolver the same pages gave 6933 checked and 2292 skipped. Light mode has no contrast check. For that and for the unresolved nodes, look at the screenshots: the spec saves a full-page screenshot of every view (41 routes x 2 widths x 2 themes = 164 files) to `test-results/route-sweep/<theme>-<width><route>.png`. Playwright empties `test-results/` at the start of every run, so copy them before you run another spec.

### `e2e/pool-images.spec.ts`

Expected last line: `[pool] cards=254 broken=0`.

On `/mock-draft` it keeps Regulation M-D, takes draft slot 1 (so no bot picks and the pool stays whole), starts the mock and opens the whole pool. The mock pool is a paged list ("Show more"), not the virtualized grid of the real draft room, so the spec clicks "Show more" until it is gone and then scrolls the list a screen at a time, waiting each time until no image on screen is still loading. A card is broken when its image ends with `naturalWidth === 0` or on the inline placeholder at the end of the fallback chain. The `[fallback]` line counts image responses with status 400 or above and the cards that failed a URL and then loaded a fallback. It asserts 254 distinct cards and 0 broken.

### `e2e/makeup-round.spec.ts`

Expected last line of output before the Playwright summary: `[errors] none` (the spec fails on any console error, page error or HTTP 400+ on any player's page).

2 players (`E2E_PLAYERS=3` for 3) play a points snake draft, 6 Pokemon each, 30 s clock, created with `timeoutAction: 'wishlist_then_skip'`. On turn 2 the player on the clock has an empty wishlist and does nothing. The server must skip the turn and record an owed pick: every pick feed gains "Skipped (make-up later)" for that team and no pick. The regular rounds go on. Then one more turn must come up labelled "Make-up" for the skipped team on every screen; that player picks and the draft completes. At every turn all screens must show the same slot (`R2 · P1`) and the same team on the clock, and exactly one screen, the named team's, says "You". Right after the skip the skipped player reloads the page: it must come back on the same turn, with the skip marker and the same picks in its feed as the others. At the end every screen's Draft Recap must list the same rosters, 6 per team. The host then deletes the draft.

Reset the local database to a clean state with `npx supabase@latest db reset`, or stop the stack with `npx supabase@latest stop`.

## Live rehearsal of the database migrations (`scripts/live-rehearsal/`)

Signed-in players on a real local Supabase (Postgres 17, PostgREST, RLS, Realtime), without a browser, Clerk or a dev server. It uses the app's own services and route handlers, bundled once from this checkout (`new`) and once from `origin/main` (`old`, what production runs). Every request to another host than `127.0.0.1` / `localhost` is refused, and no env file is read.

Needs Docker Desktop and about 10 minutes:

```bash
node scripts/live-rehearsal/run.mjs            # everything; stops its own stack at the end (--keep leaves it running)
REHEARSAL_OLD=<commit> node scripts/live-rehearsal/run.mjs   # when production runs that commit instead of origin/main
```

It has its own project (`draft-rehearsal`, ports 56420 to 56422, config in the temp folder), so other local Supabase projects are left alone. `node scripts/live-rehearsal/stack.mjs up | reset | stop | down` controls it; `down` also deletes its data, and only its own.

The run starts at migration 065 with production-like data (`seed.sql`), applies 066 to 075 one at a time and plays both app versions after each step. Each part also runs alone on the running stack:

| Part | What it proves |
|---|---|
| `upgrade.mjs [--only=066]` | time, locks, live traffic during the migration, no lost row, a second run changes nothing, the documented rollbacks (in a transaction that is undone) |
| `play.mjs [--build=new\|old] [--only=snake,season,auction,queue]` | 8-player snake draft, the league season on its rosters, 4-player auction with a pause, auto-draft; outsiders listen on every published table except `pokemon_tiers` |
| `routes.mjs [--only=tournament,...]` | tournament from create to champion, retries of create, admin list and export paging, simultaneous ticks and cron sweeps, upkeep broadcasts |
| `access.mjs` | guest, stranger, coach and host against every table, view, RPC and Realtime topic of private rooms |
| `load.mjs [--drafts=20] [--clients=8] [--limits=500,100] [--lookup=ilike\|in]` | latency, lost events, slowest queries and sequential scans. `--limits` is Realtime's row events per second for the whole project (local default and Supabase Free 100, Pro 500) |

Logs and results are in `node_modules/.cache/live-rehearsal`. The last line of each log names the failed checks. A new migration after 075 is not picked up by itself: add it to the list in `upgrade.mjs` and `run.mjs`.
