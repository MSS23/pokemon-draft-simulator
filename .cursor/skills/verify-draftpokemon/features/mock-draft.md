# Mock draft

A visitor practises a full snake draft against bots, without an account. The draft survives a reload and ends in a recap with the team, its analysis and a Showdown paste.

## Sub-features

- `mock-slot` previews three rounds on the home page and carries the chosen slot to setup.
- `mock-phone` checks slot 8 at 390 px and verifies the pick adjusts to 4 when the room shrinks to four teams. It also checks the phone pool, team budget and feed.
- `mock-setup` sets teams, roster size and draft slot, then starts.
- `mock-filter` narrows the pool by name and by type.
- `mock-practice` shows Speed, BST and abilities on each row, filters by speed, points and role with a sort, queues and reorders two Pokemon, and undoes a pick.
- `mock-touch` starts practice and drafts with real taps at 390 px.
- `mock-pick` adds a Pokemon to my team, takes its price off my budget and shows it in the pick feed.
- `mock-resume` continues the same draft after a reload.
- `mock-recap` shows my team, points spent and Team HQ, and copies a Showdown paste.
- `mock-restart` starts again with `Try again`, or returns to setup with `Quit`.

## How to get to it (user POV)

- On the home page choose slot 7, check picks 7, 10 and 23 and follow “Customize”. A fresh setup shows Pick 7. “Practice from slot 7” starts instantly. A saved draft still takes precedence.
- As a host alone in a draft lobby, follow the mock draft link. That needs a signed-in draft room, so it is not covered here.

## Driving it with Playwright

Preconditions: `V doctor` exits 0.

- **Run it.** `V drive mock-draft`. Exit code 0.
- **Phone.** Choose slot 8 at 390 px. Check picks 8, 9 and 24, open practice, then reduce the team count to 4. The selected slot must show Pick 4. Select Pick 1, start, test the Dragon filter at 320 px, return to all types at 390 px, make a pick and switch between Team, Feed and Pool. The site navigation should be hidden during the draft.
- **Set up.** Set `Teams` to 4, `Pokémon per team` to 6 and `Your draft slot` to `Pick 1`, then choose `Start mock draft`. The status reads `Your pick`, `Round 1 of 6 · Pick 1`.
- **Filter.** Type `zzzz` in `Search Pokémon`: `No Pokémon match.` appears. Clear it and choose `dragon` in `Filter by type`: every row has the dragon type.
- **Practice tools.** Rows read `Spe N · BST N`. Open `Filters`, choose `Fast (100+)` and sort `Fastest`: speeds are 100+ and descending; `Maximum points` 20 leaves rows of 20 pts or less. Queue two rows and move the second up in `Queue`.
- **Pick.** Type part of the first enabled row's name, choose the row, then `Confirm pick` in the `Confirm pick` bar. `Your team (1/6)` appears, the search clears, the budget falls by that row's price, and `#1` in the pick feed names it.
- **Resume.** Reload. The same Pokemon is still in the team.
- **Clock.** Start with a 30s `Pick timer`, wait for `26s`, queue a Pokemon and reload: `Seconds left` keeps counting down.
- **Finish.** Pick on each `Your pick` until the sixth. The recap appears with `<spent> of <budget> points spent` and a `Team HQ` region.
- **Paste.** Choose `Export roster (species only)`. The message `Roster copied` appears and the clipboard holds six Pokemon.
- **Undo.** On the next `Your pick`, pick and confirm, then `Undo my last pick`: the team is back to 1/6 at Pick 8.
- **Restart.** `Try again` shows `Your team (0/6)`. `Quit` asks first; `Quit draft` returns to setup, and a reload stays there.
- **Touch.** With `hasTouch` at 390 px, tap `Practice from slot 1`, tap a row and tap `Confirm pick`.
- **Proof.** `mock-draft/` holds setup, pool-filtered, pool-speed-filter, queue, before-pick, confirm-pick, after-pick, draft-order, undo, recap, quit-confirm, quit, phone-mini-roster and touch shots.

## Gotchas

- Bots wait 400 to 800 ms each. Wait for `Your pick`, not for a fixed time.
- Rows you cannot afford, and all rows on a bot's turn, are disabled. Every pick needs `Confirm pick`.
- The pool order puts the most expensive legal Pokemon first, so early picks use most of the budget.
- Bots are random on each start. Never assert which Pokemon a bot takes.
- `Run this draft with friends` leads to `/create-draft`, which needs sign-in. Check only its address.
