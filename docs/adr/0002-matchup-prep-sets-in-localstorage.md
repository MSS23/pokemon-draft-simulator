# 0002: Matchup Prep sets stay in the browser (localStorage)

Status: accepted (Manraj, 2026-12-10, decision A on the Matchup Prep plan).

## Context

Matchup Prep (`/league/[id]/prep`) lets a coach paste their team's real sets
(item, ability, nature, Stat Points, moves) so speed tiers and the damage calc
use them. The obvious server home, team sheets in `drafts.settings.teamSheets`
(written by `submit_team_sheet`), can be read by the whole league, so
opponents would see the sets a coach is preparing with. A private server table
would need a new schema, RLS and a migration for data that only ever helps one
person on one device before a match.

## Decision

- Pasted sets, team and opponent choices, tab, speed toggles and calc state
  live only in `localStorage`, through `useStoredState`
  (`src/hooks/useStoredState.ts`), under keys
  `prep:<leagueId>:<userId>:…` (`sets:<teamId>`, `team`, `opponent`, `tab`,
  `speed`, `calc:<teamId>:<opponentId>`).
- No database table, RPC or API route stores prep data.
- For offline use the page also keeps the last league, schedule, user id and
  rosters it loaded (`prep:<leagueId>:snapshot`,
  `prep:<leagueId>:picks:<team>:<opponent>`), because the service worker never
  caches Supabase rows.

## Consequences

- Sets are private by construction and the feature needed no migration.
- Sets do not follow a coach to another browser or device, and clearing site
  data deletes them. The page says the sets are saved in this browser only.
- On a shared device anyone using the same browser profile can read them.
- Moving to a private server table later is possible (a per-owner RLS table
  keyed by league and team); write a new ADR if that happens.
