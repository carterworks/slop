---
name: game-ui-reference
description: Capture a game's own screens as a reference, then use them to make that game's client look like the game and to check the hub's documents against what the game shows. Use when building or restyling a client, when adding a view of something the game has a screen for, or when a document needs ground truth.
---

# Using the game's own screens

`AGENTS.md` asks that a client look like its game. Do not design from memory of a game: launch it and look. The same screenshots are the ground truth for what the hub serves: hold each document against the game's screen.

## Rules

- Screenshots are a reference only. Never commit one, or anything cropped or traced from one, and never commit the game's content read off one: names, descriptions, dialogue, art (ADR 0003). Screenshots stay in your scratch folder. The few menu labels, key names and setting names needed to drive a game may be written in that game's `tools/README.md`.
- Colours sampled from a screenshot are fine to use. So is the game's interface font when it is open source and comes from a pinned npm package, so that nothing loads from another origin.
- Draw the few marks a client needs (a marker, a pin, a chevron) yourself. Do not take the game's icons.
- Launch a game only as the `in-game-check` skill says: the screen lock, the records, a throwaway profile, menus only, close, compare, report.
- **Hover, never click, on anything that spends or changes something.** Read the input hints the game shows before the first click on a new screen.

## Capturing a game

The scripts in `tools/game/` work for any Steam game by its app id; `in-game-check` says how to tell whether a game takes absolute or relative pointer motion. Run them in `nix develop .#drive`, each line below as its own command with the token on it:

```sh
tools/game/screen-lock.sh take <who> <appid>     # prints the token, once
GBSP_SCREEN_TOKEN=<token> tools/game/launch.sh -c "<saves folder under the profile>" <appid> ~/.cache/gbsp-drive/<who>
GBSP_SCREEN_TOKEN=<token> tools/game/key.sh <appid> space   # a key, held 0.15 s unless a time follows
tools/game/shot.sh <appid> <scratch>/menu.png
tools/game/close.sh <appid>                      # release only once this reports the game closed
GBSP_SCREEN_TOKEN=<token> tools/game/screen-lock.sh release
tools/game/cleanup.sh <who>
```

- **Full size for detail**: `tools/game/shot.sh <appid> out.png 1`, then crop with `magick out.png -crop WxH+X+Y +repage part.png`. On an ultrawide screen a game's interface is often in the middle 16:9.
- Write down in `games/<id>/tools/README.md` the keys and positions that reach each screen, so the next agent need not find them again.

## Matching the style

1. From the screenshots, write down the few things that make the interface itself: its colours and what each is used for, its type, the shape of its panels, how it marks selected, owned and locked things.
2. Build at 412 by 915 CSS pixels and check 360 by 740, then a tablet and a desktop.
3. Look at the real client on real saves, not only at the canned replies. Run the hub with `-client <id>=games/<id>/client/dist` so that it serves the build on disk, then:

   ```sh
   node tools/page-shot.mjs http://localhost:<port>/<id>/ out.png 412x915 4 "document.getElementById('tab-quests').click()"
   ```

   `FULL=1` captures the whole page. Read every screenshot beside the game's and keep going until nothing overlaps, clips or scrolls sideways.
4. Keep text readable where the game's is not: at least 16 CSS pixels for body text, 4.5 to 1 contrast, controls at least 44 CSS pixels tall. Where a game colour fails as text, keep it for frames.
5. Uppercase comes from CSS, never from changing the text.
6. Where the game marks the selected item by turning it light with dark text, check every element inside it: a count that kept a shared class's white became invisible on an opened panel.

## Smoke checks and fonts

- A smoke check that reads `innerText` sees text that CSS uppercases as uppercase, so make its matching ignore case.
- Make the canned numbers as long as the game's can get (a six-digit currency, not a two-digit one): short ones hid stat columns colliding at 360 wide.
- To check that times show in the browser's zone, start the smoke browser with `TZ` set far from UTC.
- Two traps in a headless browser driven over the DevTools protocol: a `const` evaluated at the page's top level throws the second time, silently, so wrap the expression in `{ }`; Chromium restores a checkbox's state on reload, so a setting kept in `localStorage` needs `autocomplete="off"` on its input or the check passes without storage. `clients/frame/README.md`, "Base UI on Preact", has the frame harness's own.
- With mobile emulation on, Chromium widens the layout viewport to hold whatever overflows, so `scrollWidth > innerWidth` stays false while the page is in fact wider than the phone. Compare against the width you set, as the harness's `sideways` does. A `width: max-content` box inside a grid item stretches its track this way; `grid-template-columns: minmax(0, 1fr)` on the grid stops it.
- Read digits in a pixel font before choosing it: in some, a `5` reads as `S`.
