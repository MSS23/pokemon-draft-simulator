# Reliability audit — 17 December 2026

League and tournament changes:
- Prep ignores cancelled fixtures when selecting the next opponent and orders candidates by week.
- Tournament commissioners playing in a match require the same confirmed result as other players.
- Trade and waiver broadcasts reuse page channels without removing them. Senders on other pages prepare Realtime authentication, join a temporary private channel, send the update, and clean up their own channel on success, failure, or a five-second timeout.

Remaining risks and coverage gaps:
- `TradeService.counterTrade` closes the original proposal before inserting its replacement. An insert or network failure can leave the original countered without a replacement. This requires a transactional database RPC and manually applied migration; a client rollback cannot safely repair concurrent changes. No migration was added in this release.
- Code and unit-test coverage of league schedules, prep, tournament creation/start/report/join, trade/waiver services and match scoring does not prove authenticated multiplayer behavior against the deployed database. Run the documented local multiplayer suites with Clerk development credentials and local Supabase; production users/data were not used for destructive testing.

