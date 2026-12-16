# Glossary

Terms as this codebase uses them.

| Term | Meaning |
|---|---|
| Draft | One drafting session (`drafts` row). Formats: snake, tiered or auction. Status in the DB: `setup`, `active`, `completed`. The client draft state calls the active phase `drafting`. |
| Room code | The 6-character code players share to join a draft. It appears lowercased in `/draft/<code>` URLs. |
| Team | One drafter's roster in a draft (`teams` row), with `budget_remaining` and `draft_order`. |
| Participant | A user (Clerk id or guest id) attached to a draft, optionally to a team. A team can have more than one participant (co-owned team). |
| Pick | One Pokémon taken by a team (`picks` row). Created only by `make_draft_pick` or the `system_*` RPCs. |
| Turn | `drafts.current_turn`, 1-indexed. Snake order reverses each round. |
| Movepool | The moves a Pokémon can learn in the format's game (Champions, Gen 9 or Gen 6), from that source's `prep_<hash>.json` (Matchup Prep). |
| Prep rules | What a format means for Matchup Prep: level, stat system, calc generation, movepool source, Tera, Megas, doubles and hint text (`getPrepRules` in `src/lib/prep/format-rules.ts`, ADR 0003). |
| Stat Points (SP) | Champions' replacement for EVs: 0-32 per stat, 66 in total, level 50, IVs 31. n SP gives the same stat as 8n - 4 EVs (`src/lib/prep/stats.ts`). |
| Investment | A spread in the format's own unit: Stat Points in Champions, EVs (0-252 per stat, 510 in total) elsewhere. |
| Matchup Prep | The `/league/[id]/prep` and `/draft/[id]/prep` pages (shared `PrepWorkspace`): movepools and flagged moves, type weaknesses, speed tiers and a damage calc for your team against an opponent. Your pasted sets stay in the browser (ADR 0002). |
| Build (prep team builder) | The second Matchup Prep tab: the up-to-6 Pokemon you bring to one matchup (a starred likely 4) and each one's item, ability, nature, Stat Points or EVs, Tera Type (where allowed) and moves, with Showdown paste import and export. Feeds the Calc and Speed tabs. Logic in `src/lib/prep/team-builder.ts`. |
| Matchup doc | The first Matchup Prep tab: one scrolling page of your team against one opponent (summary tiles, rosters, types, speed, their moves, threats, private notes) with a sticky section nav. Logic in `src/lib/prep/matchup-doc.ts`. |
| Hole | A type that 3 or more of a team's Pokémon are weak to, with more weak than resist (`teamTypeChart` in `src/lib/prep/type-matchups.ts`). |
| Verdict | Per attacking type, the sheet's OVR. WEAK rule: resist when the team's resists (immunities included) outnumber its weaknesses, ntrl when equal, weak when fewer. Only certain multipliers count; a possible ability (`*`) does not. |
| Team HQ | Analysis of one drafted team: points, stats, defence matrix with verdicts, role coverage and private notes (`TeamHQPanel`). In the draft room (`hq` view) and read-only on the results page. |
| Team HQ design system | The shared card, header, chip, stat bar, stat tile and collapsible block in `src/components/team-hq/ui.tsx` that every Team HQ and Matchup Prep surface uses. |
| Game differential | Games won minus games lost across a team's completed league matches, from `match_games`. A match with no game rows counts as a 1-0 series for the winner (marked estimated). Second key of the `record_game_diff_h2h` tiebreak. |
| Fixed schedule | A league schedule pasted or imported by the commissioner (`parseScheduleImport`) instead of the random round robin. Re-importing replaces unplayed matches only. |
| Flagged move | A move or ability (`ab:Name`) in one of the categories coaches always check, such as speed control or Fake Out (`FLAG_CATEGORIES` in `src/lib/prep/flags.ts`). |
| Format | A legality and cost rule set (`src/lib/formats.ts`). Default: Pokémon Champions Regulation M-D (`vgc-reg-md`); M-C (`vgc-reg-mc`) stays selectable. |
| Cost | Points a Pokémon costs. For built-in formats the server-authoritative cost is the `pokemon_tiers` row written at draft creation. |
| Tiered draft | Snake draft where each tier has a per-team slot cap (`tierConfig.tiers[].slotsPerTeam`). |
| Auction | Nominate a Pokémon, then live bidding until the timer ends; `resolve_auction` settles it. |
| Spectator | A participant with no team (`participants.team_id` NULL), or a public-draft viewer with no participants row. Watches the draft; cannot pick and cannot see draft chat. |
| Draft chat | One message room per draft (`chat_messages`), open to players (participants with a team) and the host only. Read-only (no sends, no deletes) once the draft is completed. |
| Wishlist | A participant's private priority queue used for auto-pick when their turn times out. |
| Draft tick | Server progression for absent players (`src/lib/draft-tick.ts`): auto-pick from the wishlist or skip the turn. Triggered by `POST /api/draft/[id]/tick` and the cron backstop. |
| Guest | A user without a Clerk account, identified by the httpOnly `guest-<uuid>` cookie from `/api/guest/session`. |
| JWT bridge | Clerk token (template `supabase-authenticated`) accepted by Supabase third-party auth; Postgres reads it with `public.clerk_user_id()`. Probe: `/api/health/bridge`. |
| League | A season built from a completed draft: schedule, KO-based standings, trades, waivers, playoffs. |
| Commissioner | The league's host/admin. |
