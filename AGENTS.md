# AGENTS.md

All agent and contributor guidance for this repository lives in
[CLAUDE.md](CLAUDE.md). Read it first; it applies to every coding agent,
not only Claude Code.

Key points, in case you read nothing else:

- Auth is Clerk with Supabase native third-party auth (`public.clerk_user_id()`), not Supabase Auth.
- The draft engine is server-authoritative. Write picks, auctions and turns only through RPCs (`make_draft_pick`, `resolve_auction`) and server routes; clients cannot insert into `picks`, `teams` or `pokemon_tiers`.
- Schema changes go in `supabase/migrations/` and are applied by hand: [docs/MIGRATIONS.md](docs/MIGRATIONS.md).

## Local gate

Checks run on your machine, not in the cloud. Run this before every push:

```bash
npm run check
```

It runs lint, typecheck, unit tests, a production build and a Playwright smoke, and stops at the first failure. Screenshots of 13 signed-out screens (1280 and 390 px wide; a page wider than its window fails) go to a new `gate-artifacts/gate-<time>/screenshots/` folder per run, which is gitignored; old runs are kept, so delete them when you like. The build and smoke use placeholder Supabase and Clerk values, so they cannot reach a real project. They also leave a placeholder build in `.next`: run `npm run build` again before `npm start` or `npm run e2e`.

Only one heavy check runs on the machine at a time: `scripts/with-heavy-lock.mjs` prints `[heavy-lock] waiting` until the other one ends. Without `fleet-ops` installed it runs the gate directly.

To prove a change in the running app, use the [verify-draftpokemon skill](.cursor/skills/verify-draftpokemon/SKILL.md).

1. When the gate is green and a different model has reviewed the diff, squash to one commit and merge/push to `dev`.
2. The app is hosted on Vercel, which does not build from Git: `git.deploymentEnabled` is `false` in `vercel.json`. This repo has no Render service or `render.yaml`. GitHub workflows run only when started by hand.
3. Deploy to production only on Manraj's explicit yes. Then verify the live URL. On Vercel:

```bash
vercel deploy --prod --skip-domain      # builds on Vercel, does not touch the live domain
# open the printed URL: home, /mock-draft, /sign-in and /api/health must load
vercel promote <that URL>
```

Never deploy a build made on Windows (`vercel build` + `vercel deploy --prebuilt`): on 28 Dec 2026 it took every page down with "Expected clientReferenceManifest to be defined". To go back, `vercel promote <previous production URL>`. Database migrations are a separate step with their own yes: [docs/MIGRATIONS.md](docs/MIGRATIONS.md).

If a Render service is ever added, set its Auto-Deploy to Off (Render builds from Git by default) and deploy by hand, also only on that yes: Render dashboard > the service > Manual Deploy > Deploy latest commit.
