# Theme

A visitor switches between light, dark and the device setting. The choice holds across pages and reloads.

## Sub-features

- `theme-dark` and `theme-light` switch the whole site.
- `theme-keep` keeps the choice after a reload and on other pages.
- `theme-system` follows the device.

## How to get to it (user POV)

- Choose `Toggle theme` in the header of any page, then `Light`, `Dark` or `System`.

## Driving it with Playwright

Preconditions: `V doctor` exits 0.

- **Run it.** `V drive theme`. Exit code 0.
- **Dark.** On `/formats`, choose `Toggle theme`, then `Dark`. The page turns dark.
- **Keep.** Reload, then open `/mock-draft`. Both are dark.
- **System.** Choose `System`. The page follows the light device setting. With the device set to dark, a reload is dark.
- **Light.** Choose `Light`. The page is light although the device is dark.
- **Proof.** `theme/` holds light, dark, dark-other-page and light-on-dark-device.

## Gotchas

- The `dark` class on `<html>` is the state to wait for. Colours fade for a moment after it changes.
