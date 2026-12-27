# Browse formats

A visitor compares the supported rulesets, opens one, and sees every legal Pokemon with its price, plus a suggested roster size and budget.

## Sub-features

- `formats-index` lists the formats in groups.
- `formats-open` opens each listed format.
- `formats-pool` shows the pool by price, and the totals agree.
- `formats-search` filters the pool by name (`Search legal Pokémon`, name `q`); the page has one `<main>`.
- `formats-start` offers a draft in that format.
- `formats-back` returns to the list through the breadcrumb.
- `formats-unknown` answers 404 for a format that does not exist.

## How to get to it (user POV)

- Open `/formats` directly or from a search result.
- Choose `formats page` or `Browse formats` in the league guide (driven by the `league-guide` journey).
- Open `/formats/<id>` directly, for example `/formats/vgc-reg-md`.

## Driving it with Playwright

Preconditions: `V doctor` exits 0.

- **Run it.** `V drive browse-formats`. Exit code 0.
- **List.** Open `/formats`. The groups `Pokémon Champions`, `VGC (Scarlet & Violet)` and `Smogon singles` appear, and every format link returns 200.
- **Open.** Choose the Regulation M-D link. The address is `/formats/vgc-reg-md` and the heading ends in `draft league`.
- **Pool.** `Legal Pokémon`, the sum of the counts beside each price and the number of listed Pokemon are equal.
- **Search.** Type `garch`: only Garchomp is listed with `1 match`. `regigigas` sits under 10 points. Clearing restores every row.
- **Start.** `Start a … draft` points to `/create-draft?format=vgc-reg-md`.
- **Back.** Choose `Formats` in the breadcrumb. The list returns.
- **Unknown.** Open `/formats/no-such-format`. The status is 404 and `Page not found` appears.
- **Proof.** `browse-formats/` holds index, format-top, format-pool, format-search and unknown-format.

## Gotchas

- Sprites load lazily from other hosts. A missing image can be the network, not the page.
- The journey checks that the three pool counts agree, not a fixed number, so a new regulation does not break it.
- `/create-draft` needs sign-in. Check only the link's address.
