# Goal report: production-ready pass

Branch: `goal/2026-12-11-production-ready` (local only, nothing pushed, merged or deployed; `ci/migrate-pipeline` untouched).

**Status: in progress.** The code fixes below are committed and unit-tested. The rebuild and the headless browser pass after these fixes have not been run yet, and the UI polish pass has not started. See "Still to do".

## Assumptions

- `dev` was 29 commits behind `origin/main` (it lacked the matchup document, the private-room 404 fix, the chat crash fix and eight polish passes). The branch was cut from `dev` as asked, then `origin/main` was merged into it locally so the work starts from the shipped code.
- Two local-only commits were cherry-picked: `cd1e74e` (Champions movepool data for Matchup Prep) and `d4ee154` (2 to 8 player e2e against local Supabase + Clerk dev).
- "Matchup prep view inside the table" was read as: each standings row expands to that team's week-by-week schedule, and every line links to the matchup document.
- Browser checks use the local Supabase Docker stack and the Clerk development instance. Production was not touched: `.env.probe-temp` holds live keys and was not used.

## Baseline (before any change)

- `tsc --noEmit`: clean.
- `vitest run`: 107 files, 1160 passed, 5 skipped.
- `next build`: exit 0, no warnings.

## Fixes

### Sprites and Regulation M-D (commit `5574939`)

- Regulation M-D (`vgc-reg-md`) is the default and loads 254 species (checked by loading the pool from the static dex).
- Every one of the 254 species had a working image, but 13 requested a Showdown gif under the PokeAPI default-form name first, got a 404 and only then fell back (Tatsugiri, Palafin, Squawkabilly, Maushold, Basculegion, Indeedee, Morpeko, Toxtricity, Mimikyu, Lycanroc, Gourgeist, Aegislash, Meowstic). Across the whole dex it was 88 of 1,262 entries.
- `toShowdownName` now maps those names. Ids with no gif anywhere (late Gen 9 species, the Champions Megas) start at official artwork.
- Dashboard, draft results, match, tour and broadcast pages had a one-step fallback that ended on a broken image for those ids. They use the shared chain now.
- Verified live: `scripts/check-sprites.ts` reports `1262 entries checked, 0 with a missing first image`.
- Tests: `tests/pokemon-image-chain.test.ts`.

### League table and schedule (commit `fc3505c`)

- New: standings rows expand to the team's schedule (`TeamFixtureList`), with Prep / Recap links to the matchup document. The viewer's own team opens by default. Season Schedule rows are real links.
- Commissioner override picked the winner from KO totals, so fixing a score typo could flip a best-of-3 result. There is now a Winner select.
- Rankings and Stats tabs vanished from the nav on every page except the hub.
- A split-conference Rankings page listed both conferences.
- Conference B never saw its cross-conference matches, and its season ended before them.
- An empty week hid the week arrows; End Season stayed clickable after the season ended; the last week could not be force-closed.
- Cancelled matches looked unplayed on the hub, schedule and matchup pages.
- Matchup and schedule pages went blank on a load error; fixture cards spun forever when the roster read failed.
- Tests: `tests/league-schedule-view.test.tsx`.

### Multiplayer draft (commit `71db3a1`, migration 057)

- Undo never appeared: the client gated on `settings.allowUndos`, which nothing wrote. It now reads `drafts.allow_undos`, the column the server checks.
- Host Skip wrote the next turn from the client. In a `wishlist_then_skip` draft that lost the team's owed pick and, on the last turn, left the room live with nobody on the clock. New `host_skip_turn` RPC runs the timeout code.
- Reset and undo left owed picks, the pending timeout penalty and queue availability behind. Two triggers clear them.
- The "Turn Changed" toast never matched the server message.
- Tests: `tests/draft-undo-skip-reset.test.ts` (source and SQL assertions; see limits below).

## Not verified / known limits

- Migration 057 is applied to the **local** database only. `host_skip_turn` and the two triggers have not been exercised end to end (no PGlite or browser test plays a skip, undo or reset yet).
- Audit findings not fixed yet (from a read-only code audit, not reproduced):
  - A hung pick request has no timeout, so the picker's room can stay on the optimistic state.
  - `?isHost=true` in a shared URL shows host controls to a non-host (RLS blocks the writes, but End Draft and the timer buttons toast success).
  - Ping toasts "Ping Sent" without knowing it was delivered.
  - After five failed tick retries a client stops retrying, so a clock can sit at 0:00 until the five-minute cron.
  - Undo on a paused draft resumes it (only reachable by a direct RPC call).
- An odd split-conference league leaves one team without a cross-conference match.
- Tournament fixes from another session sit in PR #57 (not merged) and are not on this branch.

## External blockers (need you)

- **Production database:** migration `20261211120000_host_skip_and_rollback_cleanup.sql` must be applied to the live Supabase project before this branch ships. Until then Host Skip fails there with "Failed to skip the turn".
- The local `.env.local` now carries the local Supabase and Clerk dev values (the Vercel-created original is saved as `.env.local.vercel-bak`).

## Still to do

1. `tsc`, full `vitest run` and `next build` on the final tree.
2. Headless browser pass: smoke spec, 2 and 4 player drafts, league hub with the new schedule rows, phone widths; zero console and network errors.
3. UI polish pass (desktop and mobile).
4. The unfixed audit findings above.

## Verification run on the final tree (2026-12-11)

- `tsc --noEmit` exit 0; `vitest run` 110 files, 1181 passed, 5 skipped; `next build` exit 0, no warnings.
- `e2e/multi-player-draft.spec.ts`, 4 players, local Supabase + Clerk dev: **passed** (24 picks, pick lag median 117 ms, max 207 ms).
- `e2e/smoke.spec.ts`: **8 passed, 9 failed.** Every failure is the same console error on a signed-out page: `Failed to fetch RSC payload for http://localhost:3000/dashboard`. The nav prefetches the Clerk-protected `/dashboard`. Not fixed. Not checked whether it also happens on production (the Clerk dev instance adds a handshake redirect).
- League hub at 375 px, signed in as the host, on a league seeded by SQL in the local database (`Goal Check League`, id `6c71ddc9-913c-449a-8fbb-6a5e61a78d51`, still there): 4 expand buttons, the viewer's team open by default, 3 schedule lines each linking to its matchup document, no horizontal overflow on the hub or the matchup page, no broken images.
  - Console: 4 x `406` from `drafts?select=host_id` (`isLeagueCommissioner` uses `.single()`). The seeded league sits on a soft-deleted draft, which is the likely cause; not confirmed on a live draft.
  - Network: only aborted `_rsc` prefetches (`net::ERR_ABORTED`) besides those 406s.
  - A cancelled match line still says "Prep".

## New bug found, not fixed

`recalculate_league_standings` (`20261124150200_league_results_rpcs.sql:111`) sets `point_differential = 0`, but that column is `GENERATED ALWAYS AS (points_for - points_against)` in a database built from the repo migrations. Completing a match there fails with `column "point_differential" can only be updated to DEFAULT`, so no league result can be recorded on the local stack. Whether production has the generated column was not checked. Because of this, the hub check above shows only upcoming and cancelled lines; W/L/D lines are covered by unit tests only.

## Second pass (2026-12-11, commits `cee00e5`, `190a626`)

- **Fixed:** `recalculate_league_standings` no longer writes the generated `point_differential` (migration 058, `20261211130000_standings_generated_differential.sql`). Checked on the local database: two results recorded, standings `1-0-0 / 0-0-1 / 0-0-1 / 0-1-0`, the best-of-3 winner with the lower KO total ranks first.
- **Fixed:** sidebar and bottom nav no longer prefetch Clerk-protected routes. `e2e/smoke.spec.ts` is now **17 passed, 0 failed**.
- **Fixed:** the commissioner check uses `maybeSingle`, which was the source of the 4 x `406` on the league hub. Unit-tested; the browser check was not re-run after this one fix.
- League hub at 375 px, re-run with results recorded: lines read `Wk 1 vs Team P3 9-10 W Recap`, `Wk 2 ... Cancelled`, `Wk 3 ... Upcoming Prep`; no overflow, no broken images. Remaining network noise is aborted `_rsc` prefetches only.
- Both new migrations (057, 058) are on the **local** database only and must be applied to production before this branch ships.

Still open: the UI polish pass, an end-to-end test of host Skip / undo / reset, a full `vitest run` after the last two commits (only the touched suites were run), and the unfixed audit findings listed above.

## Third pass (2026-12-11, commits `1c479b3`, `75104a3`)

- **Host Skip, undo cleanup and reset cleanup exercised on the local database** (psql, inside a transaction that was rolled back, host identity set through `request.jwt.claims`):
  - a non-host is refused: `Only the host can skip a turn`;
  - the host's skip runs the server code (`"skipped": true`), and a queued timer change is applied (`timeLimit=45`, `pendingTimerChange` removed);
  - moving the turn back from 5 to 4 deletes the owed pick for turn 4, keeps the one for turn 2 and clears the pending penalty;
  - resetting to `setup` deletes every owed pick;
  - deleting a pick makes its queue entry available again.
  - Not exercised: a skip that records a new owed pick through `system_timeout_skip` (in the test draft nobody could afford a pick, so the skip completed the draft), and the Undo button in a browser.
- **Fixed:** `?isHost=true` is only a hint until participants load; after that `is_host` decides.
- **Fixed:** cancelled match lines say "View", not "Prep". Two icon-only buttons (league back, watch-drafts refresh) have labels.
- **UI sweep** (headless Chromium, 10 pages at 375 px and 1440 px: `/`, `/join-draft`, `/mock-draft`, `/formats`, `/formats/vgc-reg-md`, `/watch-drafts`, the league guide, `/sign-in`, `/about`, the league hub signed out): no horizontal overflow, no broken images, no console errors, no HTTP 4xx/5xx. This is an automated sweep; I did not review each screenshot by eye, and the signed-in draft room was covered only by the 4-player e2e.
- **Final tree before the last a11y commit:** `tsc` clean, `vitest run` 112 files / 1186 passed / 5 skipped, `next build` exit 0, `e2e/smoke.spec.ts` 17 passed, 4-player draft passed (lag median 120 ms). After the a11y commit only `tsc` and the touched suites were re-run.

## Open at the end of this session

- Audit findings not fixed (none reproduced): no timeout on a pick request; Ping reports "sent" without confirming delivery; after five failed tick retries a clock can sit at 0:00 until the five-minute cron; End Draft and the timer buttons toast success on a zero-row write.
- No by-eye design review of every page; no signed-in screenshot review of the draft room on a phone.
- Migrations 057 and 058 are on the local database only. **Apply both to production before shipping.**
- PR #57 (tournament fixes, another session) is not on this branch.


## Fourth pass (2026-12-11, commit `42b2ec0` and the one after it)

Fixed, each with a regression test:

- **Pick request timeout.** `make_draft_pick` aborts after 15 s (`PICK_TIMEOUT_MS`). The room ignores refreshes while a pick is in flight, so a request that never settled froze the picker's view.
- **Clock stuck at 0:00.** After the five fast attempts the expiry tick keeps asking every 15 s for about nine minutes, past the five-minute cron.
- **Timer change reported success on a refused write.** `updateTimerSetting` throws when the update changed no row.
- **Ping reported "sent" unconditionally.** It now reports success only when the broadcast `send()` returned `ok`.
- **Format select cut off the regulation letter on phones** ("Pokemon Champions Regulation M-"), on `/mock-draft` and `/create-draft`. The trigger wraps to two lines; checked at 375 px.
- **Not changed, on purpose:** `endDraft` still treats zero changed rows as a no-op. An existing test (C-07) pins this: the cached state can still say `active` when the last pick has already completed the draft. A non-host therefore still sees a success toast from End Draft, although the database refuses the write. This is a display issue only.

End-to-end evidence added:

- `e2e/multi-player-draft.spec.ts` now includes a **host undo** after pick 2 (every screen must show only the same player on the clock) and a **mid-draft page reload** after pick 4. Passed twice in a row with 4 players (24 picks each, pick lag median 106 and 113 ms, max 205 ms). One earlier run failed because my first version of the undo check looked before the other screens had refetched; clients follow an undo through the debounced refetch (300 ms), so for a moment the previously-next player still reads "on the clock". The server rejects a pick from that player.
- **Skip that records an owed pick**, local database, rolled-back transaction: `host_skip_turn` returned `"owed": "queued"`, one `draft_owed_picks` row (turn 3, attempt 1) and one team with the penalty flag; moving the turn back to 3 removed both.
- **By-eye review** of the phone and desktop screenshots for `/`, `/mock-draft`, `/formats/vgc-reg-md`, `/watch-drafts`, the league hub and the reloaded draft room. Only the format select needed a fix.

Final tree: `tsc` exit 0; `vitest run` 113 files, 1192 passed, 5 skipped; `next build` exit 0, no warnings; `e2e/smoke.spec.ts` 17 passed; 4-player draft with undo and reload passed twice.

## What is still not verified or not done

- **Production database:** migrations 057 (`20261211120000_host_skip_and_rollback_cleanup.sql`) and 058 (`20261211130000_standings_generated_differential.sql`) are applied to the local database only. I did not touch production, as instructed. Host Skip calls an RPC that does not exist there until 057 is applied. This is the one external blocker.
- Auction drafts, tournaments and the make-up round were not driven in a browser in this pass. Timer expiry and auto-pick were not driven in a browser either (unit tests only).
- A network drop (offline, then back) was not simulated; the reconnect check is a page reload.
- 8-player e2e was not re-run in this pass (4 players only).
- The by-eye review covered the pages listed above, not all ~40 routes. Signed-in pages other than the draft room and league hub were covered only by the automated sweep or not at all.
- The league hub is readable signed out ("Viewing only") even when its draft is private. I did not check whether that is intended.
- The seeded `Goal Check League` and `.env.local` changes (original saved as `.env.local.vercel-bak`) remain on this machine.


## Fifth pass (2026-12-11): zero errors in the draft room

- **Fixed:** every draft room requested `/sounds/your-turn.mp3`, which has never existed (HTTP 404 and a console error on each player's page at each of their turns). The call is removed; the room already plays the synthesized turn sound (`draftSounds.play('your-turn')`). Regression test added.
- The 4-player spec now records every HTTP 4xx/5xx and console error per player and prints them. Last run: **`[errors] none`**, with the host undo and the reload, 24 picks, pick lag median 177 ms, max 270 ms.
- Final tree: `tsc` exit 0; `vitest run` 113 files, 1193 passed, 5 skipped; `next build` exit 0; `e2e/smoke.spec.ts` 17 passed; 4-player draft passed.
- **Environment note:** during this pass another project on this machine started serving on port 3000. Two runs failed against it (connection refused, then that project's 404 page). I did not stop it. The final runs used a build for port 3210 (`NEXT_PUBLIC_CLERK_AUTHORIZED_PARTIES` and `NEXT_PUBLIC_SITE_URL` set in the shell only; `.env.local` unchanged). The `.next` folder currently holds that port-3210 build; run `next build` again before using port 3000.

## Sixth pass (2026-12-11): the gaps the last report listed

**Draft engine, in a browser (4 signed-in players, Regulation M-D, 30 s clock):**

- Timer expiry: at pick 5 nobody clicked; the clock ran out and the server moved the turn on every screen (`[timer] ... turn moved`).
- Network drop: one player's browser context was set offline during pick 7, then back online; its pick feed matched everyone else's (`[offline] ... caught up`). Playwright's offline mode may not close an already-open WebSocket, so this proves catch-up after failed HTTP requests, not necessarily a socket reconnect.
- Host undo (pick 2) and a page reload (pick 4) as before. Run passed. The only logged error was a wishlist request aborted by the deliberate reload; the spec now mutes a page while it reloads.
- The spec now drafts in `vgc-reg-md` by default (`E2E_FORMAT`), with `E2E_TIME_LIMIT` for the clock.

**Sprites, rendered in a browser:** all 1,262 species and forms (254 Regulation M-D species among them) were loaded as images inside a page of the app, under the app's own Content-Security-Policy. First URL failed: 0. No image at all: 0. (`SPRITE_URLS_OUT=<file>` on `scripts/check-sprites.ts` writes the chains that check uses.)

**All routes, signed in, 375 px and 1440 px (39 routes x 2):** checked for horizontal overflow, broken images, buttons with no accessible name, error text, console errors and HTTP 4xx/5xx. Fixed everything it found:

- Icon-only buttons with no name: back buttons on create/join tournament, tournament, matchup, live score, team and weekly-results pages; lobby and watch-drafts refresh; league admin edit-result, pin and delete; the host toolbar's Ping, Undo, Skip, **End draft** and settings toggle.
- `/spectate` printed `NaN` for the last-activity time of every draft.
- League free-agents page logged a 406 when the league's draft was gone.
- League admin match list showed `0 - 0` for unplayed and cancelled matches and raw lowercase statuses; now `vs` and capitalised.
- Second sweep after the fixes: no overflow, no broken images, no error text, no console or HTTP errors on any route. Not covered by the sweep because no data existed locally: `/draft/[id]/results`, `/match/[id]`, `/tournament/[id]` (see the tournament test below).
- By-eye review this pass: draft room, create-draft and league admin on a phone.

**End Draft:** on a zero-row write it now re-reads the draft. Already completed is a no-op; still running is an error, so a non-host no longer gets a success toast. Two unit tests.


## Production migrations applied (2026-12-11, on the owner's instruction)

- `20261211120000_host_skip_and_rollback_cleanup` (057) and `20261211130000_standings_generated_differential` (058) are applied to the production Supabase project and the ledger rows carry the repo versions and names (ledger 90 rows, repo 90 files).
- Checked after applying: both triggers exist; `host_skip_turn` is executable by `authenticated` and not by `anon`; `recalculate_league_standings` keeps the knockout filter and no longer contains `point_differential = 0`. No production RPC was called to exercise them.
- **Bug of mine caught before applying:** 058 as first committed was built from the pre-knockout function body and would have undone `20261211091250_knockout_standings` (tournament records back to 0-0-0). The file now carries the knockout filter in both places, the regression test asserts it, and the local database was re-applied from the corrected file.
- On production `standings.point_differential` is a plain column, so 058 still writes it there through its guarded branch; on a database built from the repo migrations it is generated and is not written.
- The external blocker listed earlier (migrations local only) is closed.


## Seventh pass (2026-12-11): tournament and auction in a browser

Final tree, port-3210 build: `tsc` exit 0; `vitest run` 114 files, 1196 passed, 5 skipped; `next build` exit 0; `e2e/smoke.spec.ts` 17 passed; 4-player draft (M-D, 30 s clock, undo, reload, timer expiry, offline player) passed, `[errors] none`.

**Knockout tournament (`e2e/tournament.spec.ts`, 4 players, all through the real UI): passed, `[errors] none`.** Create wizard, join by code, start, results through the match recorder, two semi-finals, final, champion shown to every player. Two app bugs fixed on the way, each with a unit test:

- `/tournament/[id]` only refetched in the lobby, so nobody saw the bracket advance and the host could re-record a confirmed match. It now polls every 5 s while the bracket is live (`shouldPollTournament`).
- The match dialog had no title (Radix console error). It has a screen-reader title.

**Auction draft (`e2e/auction-draft.spec.ts`, real UI except draft creation):**

- 2 players: **passed**, `[errors] none` (nominate, bid, timer expiry resolves the auction, budgets, completion).
- 3 players: **fails, open app bug.** Auctions 1-4 pass. After a "Nomination skipped (roster full or out of budget)" row, the next auction is `active` in the database but one player still shows "Waiting for ... to nominate" 20 s later. Seen on p1 in one run and p2 in another. The agent also saw the header name the wrong team on the clock. Cause not found. I tried one fix (ignore late events for older non-active auction rows in `useDraftAuction`); it did not change the result, so I reverted it. Screenshot from the first failure: `test-results/e2e-two-player/err-auction-p1.png`.

**So the goal is not fully met:** auction drafts with three or more players have a known desync after a skipped nomination.

Also still not covered: best-of-3 and double-elimination tournaments, the make-up round in a browser, an 8-player run in this pass, and `/draft/[id]/results` and `/match/[id]` in the route sweep. Three test tournaments remain in the local database (no delete control exists).

## Eighth pass (2026-12-11): auction desync fixed; last route and picker checks

**3-player auction desync: root cause found and fixed.** About 150 s after a room opens, Supabase Realtime closes the private `auction-live:<draft>` channel because its Clerk token expired. `useDraftAuction` retried only on `CHANNEL_ERROR` / `TIMED_OUT`, never on `CLOSED`, and a nomination does not change `current_turn`, so nothing reloaded the auction. The "Nomination skipped" row was a coincidence of timing. The hook now rejoins on `CLOSED`, refetches the current auction on every `SUBSCRIBED`, and drops a fetch that started before a live event. Evidence (WebSocket frames per player) and the fix came from a sub-agent; I reviewed the diff.

- Sub-agent's runs after the fix: 3 players passed twice, 2 players passed once, each `[errors] none`.
- **Not re-verified by me:** my own rerun of the auction spec and the 4-player draft on the final build could not complete, because Docker Desktop (the local Supabase stack) stopped during the run. The one auction run I started failed on HTTP 500 from the local database API, not on the app.
- The token still expires before it is refreshed; the channel now recovers. The gap length was not measured.

**Auction header named the wrong team** (it used the snake rule). `auctionNominatorTeamId` in `src/utils/draft.ts` now gives the rotation the SQL uses. Unit-tested; not re-observed in a browser.

**Pool picker images (sub-agent, not re-run by me):** `/mock-draft` in Regulation M-D: 254 cards, 0 broken. Real draft room in `vgc-reg-md`, scrolling the whole virtualized grid: 254 cards, 0 broken. The temporary spec was deleted, not kept.

**`/draft/[id]/results` and `/match/[id]` at 375 px and 1440 px (sub-agent):** 0 console errors and 0 HTTP errors. Fixed: results button row overflowed by 126 px on a phone; the back link covered the title; the breadcrumb Home link had no name; CSS `capitalize` undid `formatPokemonName()`; the match page truncated the team name.

**Final tree, checks I ran myself:** `tsc` exit 0; `vitest run` 116 files, 1205 passed, 5 skipped; `next build` exit 0; smoke 17 passed; tournament spec passed, `[errors] none`.

## Open at the end of this session

- **Re-run needed once Docker Desktop is up:** auction spec with 2 and 3 players and the 4-player draft, on the final build.
- **New bug reported by the sub-agent, not investigated:** a points snake draft did not end when one team was full and the other could afford nothing; Host Skip kept returning the turn and `current_turn` reached 101.
- Two older local tournaments show 0W-0L after a completed match (the newest is correct). `/match/[id]` has no `<h1>`.
- Best-of-3 and double elimination, the make-up round in a browser, and an 8-player run were not covered.
- Local leftovers: room LODYAE was set to `completed` by direct SQL for the results page; test tournaments and the seeded league remain.
- No new migration in this pass; production ledger and repo both at 90.

## Ninth pass (2026-12-11): final-build verification, never-ending draft, route review

**All browser flows pass on the final build** (port 3210, after the last `src/` change; runs by a sub-agent, logs in the scratchpad):

| Spec | Players | Result | Errors |
|---|---|---|---|
| `e2e/smoke.spec.ts` | - | 17 passed | - |
| `e2e/multi-player-draft.spec.ts` (M-D, 30 s clock: undo, reload, timer expiry, offline player) | 4 | passed | `[errors] none` |
| `e2e/tournament.spec.ts` | 4 | passed | `[errors] none` |
| `e2e/auction-draft.spec.ts` | 2 | passed | `[errors] none` |
| `e2e/auction-draft.spec.ts` | 3 | passed | `[errors] none` |

`tsc` exit 0; eslint clean; `vitest run` 117 files, 1212 passed, 5 skipped. The earlier HTTP 500 was Docker Desktop having stopped; it was restarted and the local data was intact.

**Snake draft that never ended: reproduced and fixed.** Local draft with 2 teams: one full, the other with 40 points, 3 open slots, cheapest card 15. The client reserved the cheapest cards for later slots (40 - 30 = 10 < 15) and locked every card; the server reserves 1 point per slot, so the team could still pick and the draft was rightly not complete. Host Skip handed the turn straight back and `current_turn` reached 101.

- `getMaxAffordableCost` (`src/utils/budget-feasibility.ts`): when the reserve would lock every card, the team may spend its whole budget, as the server allows.
- Migration `20261211140000_host_skip_only_team_left.sql` (059): `host_skip_turn` refuses with "No other team can pick. End the draft to finish it." when only the current team can pick; when nobody can, the skip completes the draft. `wishlist_then_skip` drafts and auctions unchanged. Host check and grants unchanged.
- `advanceTurn()` shows that message to the host.
- Test: `tests/draft-never-ends.test.ts` (7). Proven in psql on the local database; not shown in a browser.
- **Applied to the local database only. Production is one migration behind the repo (90 of 91).** Until it is applied there, production still has the skip loop, but the client fix alone stops the lock that caused it.

**Route review by eye** (375 px and 1440 px, signed in; about 30 routes). Fixed: `/terms` and `/privacy` rendered unstyled (`prose` has no plugin here); `/spectate` cards showed "/4 teams"; tournament placeholder drafts listed as "Snake Draft, 0 picks" on `/my-drafts`, `/history`, `/dashboard` (`isTournamentPlaceholder()`); old product names on `/feedback` and `/terms`; `/profile` email overlapped its label on a phone; `/match/[id]` had no `<h1>`.

**Tournament 0W-0L rows: stale local data, not a bug.** Both leagues recalculate to correct records; they were written in the minutes before migration 058 was corrected.

## Open at the end

- **Owner decision:** apply migration `20261211140000_host_skip_only_team_left.sql` to production.
- Seen, left alone (taste or product calls): `/my-drafts` h1 says "My League Matches"; `/spectate` hero emoji and a clipped placeholder at 375 px; profile "Total Drafts" still counts tournament placeholders; "Pokemon Draft" in three layout titles, the feedback API footer and a notification default; `/lobby` lists a full tournament as joinable; `src/lib/queue-validity.ts` has a third reserve rule.
- Not covered: best-of-3 and double elimination, the make-up round in a browser, an 8-player run in this pass, the skip refusal in a browser, dark mode. Several routes were viewed by eye at one width only after the last fixes.
- The Clerk token for the auction channel still expires before refresh; the channel now recovers.
- No external-secret blockers.

## Tenth pass (2026-12-11): first-hand rerun on the final build

Run by the main session on commit `da77333`, port-3210 build, clean tree: `tsc` exit 0; `vitest run` 117 files, 1212 passed, 5 skipped; smoke 17 passed; 4-player draft passed with `[errors] none` (log shows "pick 2 undone", "p3 reloaded", "p2 was offline during pick 7 and caught up", timer expiry at pick 5); tournament passed, `[errors] none`; auction with 2 players and with 3 players both passed, `[errors] none`.

## Production migration 059 applied (2026-12-11, on the owner's instruction)

`20261211140000_host_skip_only_team_left.sql` applied to production. Ledger row repaired to version `20261211140000`, name `host_skip_only_team_left`. Ledger 91 rows, repo 91 files, no duplicate versions. Verified after applying: `host_skip_turn` contains the new check; `authenticated` can execute it, `anon` cannot; `_migrations` has the `059_host_skip_only_team_left` row. No production RPC was called, so the new refusal is proven on the local database only.

## Eleventh pass (2026-12-11): kept specs for the route sweep, pool images and make-up round

Three new specs (commands in `docs/LOCAL_E2E.md`). All results below are from runs by the main session on the final build (port 3210, rebuilt after the last `src/` change).

| Check | Result |
|---|---|
| `tsc` | exit 0 |
| `vitest run` | 118 files, 1215 passed, 5 skipped |
| `next build` | exit 0 |
| `e2e/route-sweep.spec.ts` | `[sweep] routes=33 views=132 findings=0` |
| `e2e/pool-images.spec.ts` | `[pool] cards=254 broken=0` |
| `e2e/makeup-round.spec.ts` | passed, rosters 6/6 on every screen, `[errors] none` |
| `e2e/smoke.spec.ts` | 17 passed |
| 4-player draft (M-D, 30 s clock, undo, reload, timer expiry, offline player) | passed, `[errors] none` |
| `e2e/tournament.spec.ts` | passed, `[errors] none` |
| `e2e/auction-draft.spec.ts`, 2 and 3 players | both passed, `[errors] none` |

**Route sweep:** 33 routes x 2 widths (375, 1440) x light and dark. Fails on any console error, page error, HTTP >= 400, failed request, horizontal overflow, broken image, unnamed control, `undefined` / `NaN` text, or dark-mode text contrast below 3:1. Filtered, all `net::ERR_ABORTED` only: Next.js `_rsc` prefetches, Clerk hosts, and `HEAD` count queries whose response had already arrived.

Its first run found six dark-mode contrast faults, all fixed:
- `text-destructive` on the dark background was 1.95:1; dark `--destructive` is now `0 72% 51%` (destructive buttons in dark mode are a brighter red; the white label still reads).
- Team initials were white on emerald and amber; `readableTextColor()` (`src/utils/team-colors.ts`, tested) now picks white or near-black.
- White on green-500 / yellow-500 badges on `/draft/[id]/results`, `/my-drafts` and `/match/[id]`.

**Limits, stated plainly:** the contrast check could not resolve 2273 of 9160 text nodes (gradients, images, opacity); the sub-agent viewed the 33 dark screenshots at 1440 for those, first screen only. The same white-on-green-500 pattern remains in places the sweep did not show (`create-tournament/page.tsx:138`, `league/[id]/team/[teamId]/page.tsx:819`, `PickQueueParts.tsx:221`, `DraftProgress.tsx:143`, `230`, `422`). The pool-image spec timed out once on one slow image in the sub-agent's first run and has passed every run since; cause not found. The Draft Recap labels a make-up pick "Round 7" in a 6-round draft.

Best-of-3 and double elimination are not app features (single elimination only), so there is nothing to test.

## Twelfth pass (2026-12-11): last open items closed

- **White on green-500:** every remaining `bg-green-500 text-white` pair in `src/` (create-tournament steps, team page W badge, pick queue "next", `DraftProgress` x3) is now `bg-green-600`. None left.
- **Draft Recap label:** picks made after the last regular round (make-up or post-skip) were headed "Round 7" in a 6-round draft. They are now headed "Extra picks" (`recapRoundLabel`, `tests/recap-round-label.test.ts`).
- **Pool-image spec flake:** the single early timeout did not recur. Six consecutive runs: `[pool] cards=254 broken=0` each time. Cause of the one slow image not found; the spec names the pending card if it happens again.

Final tree, all run by the main session on the port-3210 build made after these changes: `tsc` exit 0; `vitest run` 1218 passed, 5 skipped; `next build` exit 0; route sweep `[sweep] routes=33 views=132 findings=0`; pool images 6 of 6 runs passed; make-up round passed, `[errors] none`; smoke 17 passed; 4-player draft (undo, reload, timer expiry, offline player) passed, `[errors] none`; tournament passed, `[errors] none`; auction with 2 and with 3 players passed, `[errors] none`.

## Thirteenth pass (2026-12-11): Realtime token expiry cured, reload and offline in every flow, full visual review

- **Realtime token expiry (root cause):** the Clerk template token lives 60 s. realtime-js only re-reads it on its 25 s heartbeat, and Clerk returns the cached token until about 15 s remain, so every third token reached Realtime after the old one had expired and Realtime closed every private channel (`draft:`, `chat:`, `auction-live`, `wishlist_`, `ping:`) about 150 s into a room. Unfixed build: `[realtime] closes=9 expired=9 waited=154s`. Fix: `src/lib/realtime-token-refresh.ts`, armed from `prepareRealtimeAuth()`, sends the next token 12 s before `exp` and retries each second until Clerk returns a newer one. The rejoin logic stays as fallback. Tests: `tests/realtime-token-refresh.test.ts`. Kept spec: `e2e/realtime-token.spec.ts`.
- **Auction offline bug:** when the `auction-live` rejoin threw while the player was offline it was never retried, so a returning player never saw the bid. `useDraftAuction` now retries a failed rejoin and, on the browser `online` event, refetches and restarts it. Two tests added in `tests/hooks/useDraftAuction.test.ts`.
- **Reload and offline coverage:** `e2e/auction-draft.spec.ts` now reloads a player mid-auction and takes another offline across a bid (Realtime sockets closed and refused, not only `setOffline`); `e2e/makeup-round.spec.ts` reloads the skipped player. Errors are excluded only from the offline page, during the offline window, for three listed patterns; each exclusion is printed.
- **Contrast check:** the sweep now resolves semi-transparent layers, gradients (darkest, lightest and clearest stop), ancestor opacity and gradient-clipped text: 9244 text nodes resolved, 18 unresolved (image, svg or canvas behind). It was 6933 checked, 2292 skipped. Assumption: text on a blur-only backdrop is judged by the flat colours behind the blur.
- **Visual review:** 132 full-page screenshots (33 routes, light and dark, 375 and 1440 px). The 375 px set was viewed by one sub-agent at 1:1, the 1440 px set by two sub-agents at 75%; not viewed by the main session. Fixed from it: `/match/[id]` winner pill and rank wrapping on phones; schedule trophy now on the `winnerTeamId` side; weekly results show "Cancelled" not "0-0"; matchup EV selects full-width on phones; light-mode "x½" / "x0" contrast; default-form slugs ("Maushold-Family-Of-Four") shown as the species; "1 picks"; "634m Duration" shown as hours and minutes; `/my-drafts` title; `/watch-drafts` badge wrap and light-mode "Waiting" colour; tournament champion banner on phones; auction type chips no longer fixed white text.
- **Owner-requested follow-ups:** `/profile` "Total Drafts" leaves out tournament placeholder drafts, like `/dashboard`; `/history` relabels its count "Completed Drafts" and counts championships with the same rule as `/profile` (`isLeagueTitle`, `tests/league-title.test.ts`; it used to count rank 1 in leagues still running); `/lobby` badges a full setup draft "Full" with a "Watch" button; the matchup page title is "Matchup Recap" once completed and "Matchup" when cancelled.

Run by the main session. `tsc` exit 0, `next build` exit 0, `vitest run` 1234 passed and 5 skipped, smoke 17 passed and route sweep `[sweep] routes=33 views=132 findings=0 contrast_resolved=9244 contrast_unresolved=18` are on the final build. The specs below ran on the build just before the owner-requested follow-ups (five files: labels, one count filter, one title rule) and were not rerun after them:

- `e2e/realtime-token.spec.ts`: passed. `[refresh] p1 sent 3 new tokens; seconds left on the old one each time: 12, 12, 12` (same for p2), `[realtime] closes=0 expired=0 waited=151s`, `[errors] none`.
- 4-player draft (undo, reload, timer expiry, offline player): passed, `[errors] none`.
- Tournament: passed, `[errors] none`.
- Auction, 2 players: passed. Reload agreed after 1702 ms; offline nominator showed the bid 109 ms after return; `[errors] none`.
- Auction, 3 players: passed. Reload agreed after 1177 ms; offline player showed the bid 121 ms after return; `[errors] none`.
- Pool images: `[pool] cards=254 broken=0`.
- Make-up round, 2 players: passed, `[rosters] Team P2 6/6, Team P1 6/6; same on all 2 screens`, `[errors] none`.

## Fourteenth pass (2026-12-11): items left open by the visual review, dead-control check, rejoin proof

- **Team colours:** `/league/[id]/rankings` and `/league/[id]/weekly-results` now colour a team by its position in the league's team list, like the hub. Rankings used the rank position; weekly results used a second palette.
- **`/my-drafts`:** the round is shown for active drafts only and never above the draft length (it read "Round 9" on a 6-round draft after skips).
- **Tournament:** no "Submit Team" prompt once there is a champion; in Completed Matches on phones the round badge sits under the score and names wrap instead of truncating.
- **`/lobby`:** heading is "Public Drafts" (the list holds open, idle and live drafts).
- **`/spectate`:** page title uses the standard app title style.
- **`/about`:** the fan-made sentence that repeated the footer is gone. The format and guide pages keep their own disclaimer: `tests/app/formats-pages.test.tsx` asserts it, so it is a deliberate choice, not changed.
- **Weekly results:** an unplayed match reads "Not played", not "0-0".
- **`/dashboard` "Total Drafts":** counts every draft when the list reaches its 50-row limit, so it agrees with `/profile`.
- **Wishlist after an offline spell:** `useWishlistSync` refetches on every (re)subscribe.
- **Hidden tab:** the Realtime token refresher runs at once when the tab becomes visible again.
- **Dead controls:** `e2e/route-sweep.spec.ts` now fails on an enabled button with no handler (on it or an ancestor, and not a form submit) and on a link with an empty or `#` href. 0 found on 33 routes.
- **Rejoin proof:** `e2e/auction-draft.spec.ts` now asserts that the player who went offline rejoins `draft:`, `auction-live:` and `wishlist_` (join accepted by the server) after coming back.

Viewed by the main session on the final build's screenshots: `/lobby`, `/profile`, `/history`, `/dashboard`, weekly results and rankings at 1440 px light; tournament, `/my-drafts`, `/spectate` and the completed matchup at 375 px dark. Seen there: lobby "Full" with "Watch"; Total Drafts 6 on dashboard and profile; 11 titles on profile and history; the same four team colours on rankings and weekly results; "Matchup Recap"; no "Submit Team" on the finished tournament; "Round 6" on the 6-round drafts.

Run by the main session, every check on the same final build (nothing changed after it): `tsc` exit 0; eslint on changed files exit 0; `next build` exit 0; `vitest run` 1234 passed, 5 skipped (1235 after the visible-tab test added afterwards).

- Smoke: 17 passed.
- Route sweep: `[sweep] routes=33 views=132 findings=0 contrast_resolved=9256 contrast_unresolved=18`.
- `e2e/realtime-token.spec.ts`: passed, `[realtime] closes=0 expired=0 waited=153s`, `[errors] none`.
- 4-player draft (undo, reload, timer expiry, offline player): passed, `[errors] none`.
- Tournament: passed, `[errors] none`.
- Auction, 2 players: passed, offline player rejoined `auction-live`, `bid-history`, `draft`, `wishlist_`; `[errors] none`.
- Auction, 3 players: passed, offline player rejoined `auction-live`, `bid-history`, `chat`, `draft`, `wishlist_`; `[errors] none`.
- Pool images: `[pool] cards=254 broken=0`.
- Make-up round, 2 players and 3 players: both passed, all rosters 6/6 on every screen, `[errors] none`.

The first run of the new rejoin assertion failed in both auction specs: the spec's frame parser read only one of the two Phoenix frame formats and recorded no joins. The parser was fixed; the app was not changed for it.

## Known limits (not failures)

- The token spec waits 150 s (2.5 token lifetimes). The visible-tab catch-up has a unit test (`tests/realtime-token-refresh.test.ts`, 7 tests), not a browser test.
- Undo is a snake-draft feature and is exercised in the 4-player draft; timer expiry is exercised there, in the make-up spec (timeout skip) and in the auction spec (lot closes on the clock).
- The dead-control check reads React handlers; it cannot tell whether a handler does something useful.
- Sweep screenshots viewed by the main session: all 132 views (33 routes, 375 px and 1440 px, light and dark) on contact sheets at reduced scale, plus 10 changed pages at full size; no layout fault, overflow, broken image or unreadable block seen. Text smaller than body copy is not readable at contact-sheet scale, so fine detail rests on the machine checks (contrast, dead controls, unnamed controls).
- Format and guide pages show the fan-made disclaimer in the page and in the footer (deliberate, tested).
- Nothing links to `/match/[id]` from the tournament page.
- Test data on the local database makes some numbers look odd (for example 13 tournaments, stale "Live" drafts); this is data from the e2e runs.
- Migration 059's refusal is proven on the local database; no production RPC was called.
- External-secret blockers: none. Optional dashboard setting, untested: the Clerk JWT template `supabase-authenticated` has a 60 s lifetime.
