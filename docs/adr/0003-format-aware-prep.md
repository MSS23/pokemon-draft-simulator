# 0003: Matchup Prep follows the draft's format

Status: accepted (2026-12-16).

## Context

Matchup Prep was built for Pokémon Champions: level 50, Stat Points, Champions
movepools, no Tera. Leagues can also run on VGC regulations, Gen 9 OU, Gen 6 OU
and Gen 6 RU, where every one of those assumptions is wrong, so stats, speed
tiers and damage were wrong too.

## Decision

- `getPrepRules(formatId)` (`src/lib/prep/format-rules.ts`) is the only place
  that turns a format into behaviour: level, stat system and caps, calc
  generation, movepool source, Tera, Megas, doubles, and the text of every
  hint. `PrepWorkspace` resolves it once and shares it through
  `PrepRulesContext`. Components read the rules and never test a format id.
- The rules are derived from `formats.ts` (generation, game type, category).
  Champions is the `vgc-reg-m*` ids. A missing id uses the default format. An
  unknown id, such as `custom` for a CSV pool, uses the same rules under the
  label "Custom format (Champions rules)", because a CSV draft does not record
  a generation.
- One movepool file per source (Champions, Gen 9, Gen 6), so a page downloads
  only the one it needs. All are named `prep_<hash>.json` and
  `format-manifest.json` says which is which (`prepData`). The service worker
  caches that name pattern for offline use. `prepDataHash` still names the
  Champions file for older readers.
- Spreads are kept in the format's own unit. Stat Points become EVs (0, 252 or
  SP x 8 - 4) only for stats, the calc and export.
- Saved builds and calc state record their stat system and are converted when
  they are read under another one. Nothing is rewritten until the coach edits.
  A converted spread carries the one it came from (`original`: stat system and
  values), and every conversion starts from that, so switching back is exact.
  Editing the spread itself drops `original`: the new numbers are the spread.

## Consequences

- A new format needs no Prep code unless it brings a new stat system,
  generation or movepool source.
- A full Stat Point spread can come to 512 or 516 EVs. Conversion takes the
  excess from the smallest stat, so the result is legal but can be 1 to 2
  points lower in that stat while shown as EVs. EVs that are not 0 or 8n - 4
  round to the nearest Stat Point step. The saved source spread is not changed.
- IVs always count as 31. A pasted set with lowered IVs (Trick Room) is
  imported with a note, and the IVs are not kept.
- Team HQ in the draft room and on the results page still reads the Champions
  movepools.
