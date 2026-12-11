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

Playwright starts `next start` itself, or reuses a server that is already on port 3000.

| Variable | Default | Meaning |
|---|---|---|
| `E2E_PLAYERS` | 4 | Players, 2 to 8 |
| `E2E_PICKS` | 6 | Pokemon per team |
| `E2E_CLERK_SECRET_KEY` | none | Dev Clerk secret. The spec refuses any key that is not `sk_test_`. |

The spec creates a private points draft (`vgc-reg-mc`, budget 100). Players join through `/join-draft`. Every turn is picked by whoever is on the clock, with the cheapest legal card. The spec checks that exactly one player is on the clock at each turn and that every player sees "Draft Complete". It prints pick lag, measured as the time until the next seat's pick feed shows the pick. At the end the host deletes the draft.

The pool grid virtualizes above 100 cards, so only mounted cards are in the DOM. The shared helper turns on "Hide drafted" and sorts "Cost (Low-High)" before it looks for a card. Without that, cheap cards stay unmounted and the spec wrongly reports "no affordable card".

Reset the local database to a clean state with `npx supabase@latest db reset`, or stop the stack with `npx supabase@latest stop`.
