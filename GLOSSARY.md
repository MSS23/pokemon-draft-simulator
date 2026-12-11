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
| Movepool | The moves a Pokémon can learn in Pokémon Champions, from `prep_<hash>.json` (Matchup Prep). |
| Stat Points (SP) | Champions' replacement for EVs: 0-32 per stat, 66 in total, level 50, IVs 31. n SP gives the same stat as 8n EVs (`src/lib/prep/champions-stats.ts`). |
| Matchup Prep | The `/league/[id]/prep` page: movepools and flagged moves, type weaknesses, speed tiers and a damage calc for your team against an opponent. Your pasted sets stay in the browser (ADR 0002). |
| Hole | A type that 3 or more of a team's Pokémon are weak to, with more weak than resist (`teamTypeChart` in `src/lib/prep/type-matchups.ts`). |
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
