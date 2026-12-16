# League guide

A visitor reads how to run a draft league, from choosing a format to running the season, and moves on to the formats or to a new draft.

## Sub-features

- `guide-open` opens the article from the formats page.
- `guide-steps` shows all seven numbered steps.
- `guide-links` leads to the formats page and to a new draft.

## How to get to it (user POV)

- Choose `how to run a Pokémon draft league` at the end of `/formats`.
- Choose `How to run a draft league` at the end of a format page (not driven).
- Open `/guides/how-to-run-a-pokemon-draft-league` directly (the gate's smoke does this).

## Driving it with Playwright

Preconditions: `V doctor` exits 0.

- **Run it.** `V drive league-guide`. Exit code 0.
- **Open.** On `/formats`, choose the guide link. The heading `How to run a Pokémon draft league` appears.
- **Read.** Seven headings start with a number.
- **Move on.** `Create a draft` points to `/create-draft`. Choose `Browse formats`: the formats list opens.
- **Proof.** `league-guide/` holds guide, last-step and back-on-formats.

## Gotchas

- The sidebar has its own draft links. Use the exact name `Create a draft` for the article's button.
