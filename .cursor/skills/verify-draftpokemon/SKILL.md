---
name: verify-draftpokemon
description: "Drive the real DraftPokemon web app (pokemon-draft-simulator, Next.js) in a browser and save proof. Use after changing the mock draft, the formats or guide pages, the theme or the shared layout, or whenever you must show that a signed-out screen works. Runs on a local production build with placeholder keys. For signed-in draft rooms, leagues and tournaments it points to docs/LOCAL_E2E.md."
---

# Verify DraftPokemon

The surface is a web app. This skill starts its production build on a free local port, checks it, drives it with Playwright as a signed-out visitor, and keeps the screenshots.

Every command goes through one helper. Run it from anywhere in the repo, with the dependencies installed (`npm ci --ignore-scripts`) and Playwright's Chromium present:

```bash
node .cursor/skills/verify-draftpokemon/scripts/verify.mjs <command>
```

The build and server use the same placeholder Supabase and Clerk values as the local gate (`scripts/local-gate-env.mjs`), even if `.env.local` holds real ones. There is no database, no seed data and no login. The Pokemon data is static, in `public/data`.

## Launch

```bash
node .cursor/skills/verify-draftpokemon/scripts/verify.mjs launch
```

- Ready when it prints `READY http://localhost:<port>`, the run id and the evidence folder. It prints that only after `/mock-draft` and the Pokemon data manifest both return 200.
- It reuses `.next` if `npm run check` or an earlier launch built the current source. Otherwise it builds first (2 to 4 minutes) and waits its turn for the machine-wide heavy lock. The build replaces whatever is in `.next`.
- Each launch has its own port and folder, so several instances of one build can run side by side. They share `.next`: do not run `npm run check`, `next build` or `next dev` while one is up.
- Teardown is `cleanup`, below.

## Doctor

```bash
node .cursor/skills/verify-draftpokemon/scripts/verify.mjs doctor
```

Read-only. Exit code 0 means worth driving: the process is alive and owns its port, the build matches the current source, and the server serves that build and the Pokemon data. Run it first when anything looks off. If the source changed, run `cleanup`, then `launch`.

With more than one instance up, add the run id to `doctor`, `drive` and `cleanup`.

## Drive

```bash
node .cursor/skills/verify-draftpokemon/scripts/verify.mjs drive mock-draft   # one feature
node .cursor/skills/verify-draftpokemon/scripts/verify.mjs drive all          # every feature
```

`drive` runs `doctor`, then the Playwright journey in `journeys/<feature>.verify.ts`. Features and their recipes are in [features/README.md](features/README.md). Exit code 0 means the journey passed.

To check something new, add a step to the matching journey, or a new `journeys/<feature>.verify.ts` with a `features/<feature>.md`. Import `test` and `expect` from `./journey`, use roles and accessible names as handles, and call `await proof('name')` before and after the action that matters.

## Evidence

Each run keeps its proof in `gate-artifacts/verify/<run id>/` (gitignored):

- `<feature>/NN-<step>.png` and `NN-<step>.aria.txt`: the screen and its accessibility tree, with the URL on the first line.
- `<feature>/requests.txt`: every request the page made.
- `server.log`: the server's output.

Proof standards:

- Use the path a visitor uses: click and type. Do not write `localStorage` or call app code to reach a state.
- Capture the action and its result, not only the last screen.
- Check the side effect too. The mock draft is reloaded to show it was saved, and the copied paste is read back from the clipboard.
- Every journey fails on an uncaught page error or on any request to the server that is not a GET. Requests to other hosts are blocked, except Pokemon images.
- Open the screenshots before you report. A green journey does not prove that the layout is right.

## Cleanup

```bash
node .cursor/skills/verify-draftpokemon/scripts/verify.mjs cleanup
```

Stops the server that `launch` started, only if its process still owns its port, and removes that run's `instance.json`. Evidence stays. Run it after failed attempts too. Never kill `node` by name: other projects run on this machine.

`.next` keeps the placeholder build. Run `npm run build` before `npm start` or `npm run e2e`.

## Not covered here

Signing in, live draft rooms, auctions, leagues, tournaments and joining by code need a local Supabase and Clerk development keys. [docs/LOCAL_E2E.md](../../../docs/LOCAL_E2E.md) has the setup and the specs. With placeholder keys Clerk never loads, so signed-in controls stay hidden and pages that wait for sign-in state stay on their loading view. That is not a bug in the page.
