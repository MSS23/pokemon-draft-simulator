# 2026-12-27: Batch 2, match reports and Discord webhooks

Branch `feat/batch2-match-reporting-discord`. Not pushed, not deployed.

## Shipped in code

- Batch 1 P2 polish: `getCost` matches overrides across name spellings (`overrideKey`), the home "Sample league week" card clears the phone nav at 390 px, the mock draft search placeholder fits at 390 px ("Name or ability"), the first 12 mock pool rows load sprites eagerly, and `PokemonSprite` resets its fallback per Pokemon without an effect (one `src` swap per change).
- Match reports at `/league/[id]/matchup/[matchId]/report`: Showdown replay parser and review, YouTube VOD with KO matrix or quick K/D, Bo3 tabs, the submit / confirm / approve flow. See CLAUDE.md "Match reports".
- Discord webhooks at `/draft/[id]/discord`. See CLAUDE.md "Discord webhooks".

## Migration (not applied anywhere)

`supabase/migrations/20261227120000_match_reports_discord.sql` (060):
- replaces `confirm_match_side` (adds `awaiting_approval`; old behaviour for leagues without `requireResultApproval` and submissions without warnings),
- adds `approve_match_result(uuid, text)`, commissioner only,
- adds `public.discord_settings` (service role only).

Until it is applied: the report page still submits (the old `confirm_match_side` ignores the new fields, so held results complete as before), Approve shows "needs a database update", and the Discord page says settings are not available. Nothing breaks.

## Known gaps

- Webhook URLs are stored in plain text, server side only (no encryption secret configured).
- No saved Showdown username per coach: sides come from roster overlap, with a Swap sides control.
- No Discord posts for skips, make-up rounds or pauses yet.
- `posted_keys` claims are read-then-write: two simultaneous dispatches of the same event can double-post.
