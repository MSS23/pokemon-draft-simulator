# Migration ledger: repair before any `db push`

The `Migrate` workflow (`.github/workflows/migrate.yml`) runs
`supabase db push --linked`. That command applies every file in
`supabase/migrations/` whose version is missing from the target's
`supabase_migrations.schema_migrations` table.

Production was built partly by hand (SQL editor / MCP `apply_migration`), so its
ledger does not list every repo version. A plain `db push` would replay the
missing ones. Some run `DROP TABLE IF EXISTS trades / trade_approvals CASCADE`
and rewrite RLS from older definitions.

## Status (2026-11-24)

- Fresh-DB replay of every file in `supabase/migrations/` is green (CI
  `db-contract` job, since PR #16).
- Every ledger row from `20260510174552` onward matches a repo file by version
  and name. The MCP-assigned versions were rewritten to the repo filenames,
  and the nine remote-only rows (`supa_02_rls_indexes_backfill`, `023`..`030`)
  were fetched into the repo verbatim (PR #18).
- MCP `apply_migration` stamps the ledger with the current time, not the
  filename version. After each MCP apply, repair the row:
  `UPDATE supabase_migrations.schema_migrations SET version='<file version>',
  name='<file name>' WHERE version='<mcp stamp>';`
- The 37 repo versions that had no ledger row (applied by hand before the
  ledger existed: `00000000000000_bootstrap`, `20260324114022`..`20260510163223`,
  `20260705120000`..`20260705120300`, `20260717120000`, `20260717130000`,
  `20261024190000`) were inserted as applied rows with
  `created_by = 'repair 2026-11-24'` and no `statements`. The ledger now has
  76 rows matching the 76 files one to one, so `supabase db push --linked
  --dry-run` should report up to date. Steps 2-5 below are done; keep them
  for the next time the two sides drift.

### Applied to production 2026-11-29 (fix plan Batch 1)

- `20261129120000_realtime_auction_live_insert` (`051`): adds `auction-live`
  to `realtime_draft_insert_p029` for team owners and the host only (joined
  spectators, `participants.team_id` NULL, stay SELECT-only).
- `20261129120100_user_profiles_update_grants` (`052`): UPDATE grants on
  `user_profiles` username, favorite_pokemon, twitter_profile, twitch_channel,
  nationality.
- `20261129120200_pause_resume_turn_clock` (`053`): replaces
  `drafts_server_turn_clock` so pause stores `settings.pausedRemainingSeconds`
  and resume back-dates `turn_started_at` in the database.

### Applied to production 2026-11-30 (draft chat MVP)

- `20261129180000_draft_chat_ready` (`054`): draft chat. Players and the host
  only can read or write `chat_messages` (030's public-draft SELECT is dropped),
  INSERT and DELETE need the draft to be setup / active / paused, 280-char
  CHECK (`NOT VALID`), BEFORE INSERT trigger (trim, `created_at = now()`, name
  snapshot, 1 / 2 s and 30 / 5 min per sender counted in the new
  `chat_rate_events` ledger, SQLSTATE `PT429`), UPDATE removed, `realtime_chat_select_p054` on topic `chat:<draft uuid>`. The chat UI
  is on behind `env.features.teamChat`.

### Applied to production 2026-12-28 (batch 4)

- `20261227180000_match_reschedule_proposals` (`065`): `reschedule_match`
  SECURITY DEFINER RPC (authenticated): a coach proposes up to 3 times, the
  other coach accepts one, the commissioner sets the time; proposals in
  `matches.notes.reschedule`. Until applied, only the commissioner can move a
  match (the app falls back to the direct update).

### Applied to production 2027-01-01 (2026-12-29, batch 9 pass 2)

- `20261229120000_trade_review_waiver_run_best_autopick` (`066`):
  `is_league_commissioner` (settings, else the draft host) used by every trade
  and waiver RPC and policy; `respond_to_trade` and `approve_trade` complete
  the trade in the same transaction when nothing is left to wait for; both
  teams are checked for league membership (`is_league_team`, `league_teams`),
  points or tier slots, price caps and roster size, and both budgets move
  (`check_trade_internal`, which every new offer and counter must pass too, so
  a counter that does not fit leaves the original open); `approve_trade` refuses
  a veto once the window ended (`trade_is_due`, shared with the cron), and later
  settings changes do not move that window (saved in `trades.veto_ends_at`);
  each side gives at least one Pokemon; `execute_trade` applies the cron's
  conditions to every caller, the commissioner included (`approve_trade` is the
  way past them);
  `counter_trade` closes an offer and sends the new one in one transaction; trigger `trades_check_open` and `respond_to_trade` refuse offers,
  counters and acceptances while `trade_closed_reason` gives one (trades off,
  roster lock, deadline week, Sunday lock on the league's clock);
  `settings.tradeVetoHours`, new column `trades.veto_ends_at`;
  `system_settle_due_trades` and `run_waiver_claims` (run by the draft-tick
  cron, leagues from `system_waiver_leagues`); `waiver_priority_order`;
  `process_waiver_claim` refuses instant claims in weekly leagues; new table
  `pokemon_catalogue` (id to name): `resolve_draft_pick_rule` refuses a custom
  pool id sent with another Pokemon's name, for picks, queue picks, nominations
  and claims; claims are priced
  by the draft only (the app server writes missing `pokemon_tiers` rows of an older built-in draft
  first, `src/lib/draft-prices.ts`, with `system_save_draft_prices`: prices, forme groups and
  sibling locks under the draft lock; a draft that still has none refuses claims) and
  cannot take back the Pokemon they drop; trigger
  `waiver_claims_stamp`; trigger `waiver_claims_limit` (10 pending claims per
  team, one per Pokemon); claims lock the draft for `pick_order`; trades can be
  deleted only while proposed; `waiver_claims` policies: pending claims are readable
  by their team and the commissioner only, owners delete pending claims only,
  and nobody queues while claims are off; `league_moves_ready` (the
  settings page offers veto windows and weekly waivers only when it answers);
  `system_autopick_best` with `draft_can_fill` (one forme per species);
  `system_make_pick` refuses a queued Pokemon that leaves a fillable roster
  unfillable (`pick_strands_roster`). Until applied, a coach's own pick or nomination in a custom
  pool is still priced by the name the browser sends, a counter is
  still two writes, a timeout still picks the cheapest
  legal Pokemon, trades do not move budgets, the Sunday lock is checked only in
  the app, a veto window only completes from
  an open trades page, and weekly claims wait.

After an MCP apply, repair each ledger row to the file version as above.

### Production audit (2026-12-31): `067` applied to production 2027-01-01, `068` and `069` NOT applied

The app of commit `5e9beda2` is live since 2027-01-02 09:37 UTC. It works with the database at `067`; `068` to `075` can now go in, in
order, on the owner's yes.

`066` and `067` went in on 2027-01-01 about 10:00 UTC, after the app of commit `c07fb5a` was live, with the
Supabase CLI (`db query`, one transaction per file, `lock_timeout` 500 ms). Each wrote its
`schema_migrations` row with the file version, so nothing needs repairing. Row counts and the budget total were
the same before and after, and all 45 function bodies match the files (production stores some with Windows
line ends: compare without carriage returns). `068` and `069` each wait for the owner's yes.

Order: deploy the app first, then apply `066`, `067`, `068`, `069`. The app works with none of them
applied: what they add is either missing with a message (weekly claims, Skip nomination) or falls back
to the old behaviour. An app older than this release does not work with `068` (private leagues) or `069`.
Run `SET lock_timeout = '500ms';` before `066`, `067` and `068`: a busy table then stops the migration
with nothing changed, before it can deadlock with a live request. Run it again. `069` does this itself
(40 attempts) and refuses a knockout result without a winner, sent or approved.

- `20261231120000_auction_pause_and_integrity` (`067`): pausing a draft freezes
  its live lot (`auctions.paused_at`, trigger `drafts_freeze_live_lot`; resume
  moves `auction_end` by the length of the pause), and `place_bid` /
  `resolve_auction` refuse while the draft is not active; an auction completes
  once no team can pay for the cheapest Pokemon left (`auction_min_price`, same
  price source as `nominate_auction`; a draft without saved prices keeps the old
  1-point rule); new `host_skip_nomination` (authenticated, host only); INSERT on
  `match_pokemon_kos`, `team_pokemon_status` and `spectator_events` limited to
  the people concerned; coaches write `match_games` until 10 minutes after the
  result (the app saves them right after `confirm_match_side`), and rows added
  after the result are final for them; `execute_trade` returns quietly on a
  completed trade; `submit_team_sheet` creates `settings.teamSheets`;
  `delete_user_data` clears Discord ids, team sheets, reschedule ids,
  `commissionerId` and spectator events, and locks the drafts first;
  `join_draft_atomic` seats a spectator who asks for a team. Safe with the app before and after this release.
  Test: `tests/migrations-auction-pause-integrity.test.ts`.
- `20261231130000_private_draft_visibility` (`068`): `can_view_draft(draft)`
  (public and not deleted, or host, participant, team owner, league
  commissioner) replaces `USING (true)` on the 20 SELECT policies under a draft, and
  `drafts_select_member` lets team owners and commissioners read the draft row.
  Private leagues and tournaments opened by link then need a signed-in member.
  Deploy the app first: an older app reads private leagues as anon on the server
  (for example `LeagueStatsService.getAdvancedTeamStats` in
  `/api/ai/analyze-team`) and finds nothing. Still open to all:
  `custom_formats` and `user_profiles` (closed by `069`).
  Test: `tests/migrations-private-draft-visibility.test.ts`.
- `20270101120000_history_and_private_columns` (`069`): a Pokemon dropped in
  free agency keeps its KO and status rows (`dropped_picks`, same id as the old
  pick, written by trigger `picks_keep_dropped_history`; `dropped_pick_id` and
  `dropped_scorer_pick_id` on `match_pokemon_kos`, `dropped_pick_id` on
  `team_pokemon_status`), and a reset clears them; a league or team with waiver
  claims can be deleted; `custom_formats` readable when public, by the creator
  and by people who can view a draft that uses it, and created under the own id
  only; clients select the public columns of `user_profiles` only, and
  `get_my_profile()` returns the own row; `auto_draft_opt_ins` (own row only)
  replaces `participants.auto_draft`, which stays and is always false;
  `confirm_match_side` also compares the games won, and refuses (`PT409`) a
  submission whose `basedOn` is not the result that side has now;
  `is_league_commissioner`
  everywhere a policy or function read only `settings.commissionerId`.
  Deploy the app first: older code reads `user_profiles` with `select('*')`,
  which fails afterwards, and an older draft-tick stops seeing the opt-ins.
  KO history lost before it is applied cannot be restored.
  Test: `tests/migrations-history-and-private-columns.test.ts`.

### Pending (2027-01-01, security check, NOT applied anywhere)

- `20270102120000_client_write_limits` (`070`): no client INSERT / UPDATE / DELETE on `spectator_events` and
  `custom_formats` (the app writes neither from the browser); length limits on `teams` and `user_profiles` text and
  JSON; triggers `league_teams_same_draft` and `matches_same_draft` refuse a team of another draft; `matches_winner_played`
  refuses a winner that is not one of the match's two teams. Closes a way for
  any account to fill the database past the app's rate limits. Independent of `068` and `069`: it can run first.
  Production had no row that breaks it on 2027-01-01; count again
  right before the run, because it stops on any row that does. Run with `lock_timeout` 500 ms.
  Tests: `tests/migrations-client-write-limits.test.ts` (on 067 and on 069).
- `20270103120000_profile_visibility` (`071`): the profile visibility saved in
  `user_profiles.preferences.privacy.profileVisibility` is enforced. Two policies replace `USING (true)` on
  `user_profiles` (public for all; own row, and `league_only` for people in `my_draft_mates()`), and
  `user_league_history` shows a player's seasons only to those who can read the profile row, or to the player.
  New: `profile_visibility(jsonb)`, `my_draft_mates()`, `get_profile_visibility()`, `set_profile_visibility(text)`.
  No data changes: the choices already saved count from the moment it runs. Independent of `068` to `070`. Deploy
  the app first. Run with `lock_timeout` 500 ms. It replaces the view, so compare production's
  `pg_get_viewdef('user_league_history')` with `20260324114032` first. Right after the run, count
  `SELECT profile_visibility(preferences), count(*) FROM user_profiles GROUP BY 1`.
  Test: `tests/migrations-profile-visibility.test.ts` (on 067 and on 070).

- `20270103130000_pokemon_record_recount` (`072`): `team_pokemon_status.matches_played` / `matches_won` follow
  the match result. New `pokemon_match_results` (service role only) holds what each match added and for which
  team; trigger `matches_record_pokemon` writes it on every completion, corrected winner, draw, reopening or
  cancellation, and `increment_pokemon_match_stats` does nothing. So results from the live scorer, the admin
  override and the bracket count too from then on, and a Pokemon claimed mid-season gets its status row with its
  first match. An error while counting is a database warning and never stops the result; the next save of that match counts it. No existing number
  changes: matches completed before the run are marked in `pokemon_match_results_old` and never counted. Known
  limit: correcting a result from before `072` does not move the win counts. Clients update only the death mark on `team_pokemon_status`: the commissioner, or
  a coach of the match whose saved KO row is a death. Needs `067`; independent of `068`, `069` and `070`, in any
  order, and of the app deploy. Run with `lock_timeout` 500 ms at a quiet moment: a result saved by an open tab in
  the second around the run may miss its count. Test: `tests/migrations-pokemon-record-recount.test.ts`.

- `20270103140000_shared_rate_limits` (`073`): `rate_limit_hits` (hashed client keys, expiring rows) and
  `hit_rate_limit(key, limit, window_seconds)`, service role only, so limits hold across all server instances without
  Upstash. From then on the limits are the written numbers, not three times that per instance. Needs no other
  migration. Test: `tests/migrations-shared-rate-limits.test.ts`.

- `20270103150000_push_alerts` (`074`): new `draft_push_turns` (service role only), one row per announced turn, so a
  turn sends one push alert whoever reports it; `claim_push_turn` (service role only) adds the row only for the
  current turn of a running draft, under a short share lock on the draft row; trigger `drafts_clear_push_turns` frees the turns an undo or a reset
  takes back; no client writes on `push_subscriptions`. Independent of `068` to `073` and of the app deploy: until it
  is applied the app offers no push alerts. Run with `lock_timeout` 500 ms.
  Test: `tests/migrations-push-alerts.test.ts` (on 067).

- `20270104120000_hot_path_indexes` (`075`): faster reads for members. `my_draft_ids()` is asked once per statement
  before the per-row `can_view_draft` in nine SELECT policies, plus an index on `leagues.settings->>'commissionerId'`.
  Nobody can read more or less than before. Needs `068` and `069`; running either of them again restores the slower
  policies, so run `075` after them. Run with `lock_timeout` 500 ms.
  Test: `tests/migrations-hot-path.test.ts` (compares every row nine kinds of visitor can read, before and after).

## Rules

- Do not add the `SUPABASE_ACCESS_TOKEN` / `PROD_*` secrets, or run the
  workflow against production, until the steps below are done.
- Never use `supabase migration repair --status reverted` on a remote-only
  version to make `db push` stop complaining. That is what triggers the replay.
- Always run the workflow with `dry_run: true` first (the default) and read
  the "Dry run" step output. It must list only the migrations you mean to apply.

## Steps

1. Done 2026-11-24: the duplicate version `20260403` was split into
   `20260403000000_rls_indexes.sql` and `20260403000100_rls_security_definer.sql`.
2. Compare the two sides:
   ```sh
   supabase link --project-ref "$PROD_PROJECT_REF" --password "$PROD_DB_PASSWORD"
   supabase migration list --linked
   ```
3. For every local version whose changes are already live, mark it applied:
   ```sh
   supabase migration repair --status applied <version> [<version> ...]
   ```
   Include versions applied by hand outside `main` (for example the
   `20261124*` hotfix files from PR #6) once they are merged.
4. For remote-only versions (in the ledger, not in the repo), add the missing
   file to `supabase/migrations/` (`supabase migration fetch` or `db dump`). Do
   not revert them.
5. Re-run `supabase migration list --linked`. Every row needs both a local and
   a remote version. Then run `supabase db push --linked --dry-run`. It must
   report the remote database is up to date.
6. Only now add the repo/environment secrets. In Settings > Environments >
   production, add a required reviewer.

Repeat the same steps for staging if its ledger was not built by this workflow.
