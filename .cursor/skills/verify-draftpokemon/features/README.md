# DraftPokemon verification map

This folder is the maintained source for verifying what a signed-out visitor can do. Read this index first, then use the matching feature file as the recipe.

`V` below stands for `node .cursor/skills/verify-draftpokemon/scripts/verify.mjs`.

## Baseline preconditions

- `V launch` printed `READY`, and `V doctor` exits 0.
- No seed data is needed. Each journey starts in a new browser profile, so nothing is saved from an earlier run.
- Never drive an instance that this run did not launch, and never point a journey at draftpokemon.com.

## Driving conventions

- Prefer ARIA roles and accessible names over CSS selectors. Two exceptions: `button[aria-label^="Draft "]` for pool rows and `data-testid="mock-budget"`.
- The default window is 1280 x 720, light theme. Phones hide the sidebar and show a bottom bar; the journeys do not cover that. The gate takes phone screenshots of the same pages.

## Proof and skip reporting

- Report the feature, the sub-feature IDs driven and the evidence folder.
- If a path cannot be reached, report the command you tried and what was missing. Do not count it as verified through another path.
- If a journey fails because the app changed on purpose, update the journey and the feature file together. Never loosen a check only to make it pass.

## Feature entry contract

Each file has an H1, one paragraph, then exactly four H2s: `Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright`, `Gotchas`.

## Features

- [Mock draft](./mock-draft.md): a full practice draft against bots, with resume and recap.
- [Browse formats](./browse-formats.md): the format list, each format's pool and prices.
- [League guide](./league-guide.md): the how-to article and its links.
- [Theme](./theme.md): light, dark and system, kept between visits.
