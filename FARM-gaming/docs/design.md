# Design plan

The game is a 2006-era internet inside a fake browser. Every site has its own
identity, the way real sites did, and none of them use modern SaaS defaults.
The reference points are period sites: Firefox 2 and IE7 chrome, Web 2.0
webmail with "beta" badges, stuffy bank portals, Flash-game portals, and
Geocities/warez pages.

Rules for every site:

- Copy sounds like a real 2006 site, written by the people who ran it. Spammy
  sites use too many exclamation marks; the bank uses legal boilerplate. Avoid
  generated-copy tells: eyebrow labels over headings, "A · B · C" meta
  strings, "→" on buttons, short punchy fragment sentences, cream+terracotta,
  acid-green-on-near-black as a "modern dark" theme.
- Separators are period-correct: pipes `|` in footers and nav, bevels, 1px
  borders, gradients that imitate sliced images.
- Each site owns its CSS module. Nothing is shared between sites except the
  browser chrome, so one site's look can't leak into another.
- Touch targets stay at least 40px on phones even when the desktop look is
  tiny 11px text. Sites reflow to one column under 700px.

## Wayfarer (browser chrome)

- Color: toolbar silver `#e4e2dc` to `#c9c6bd`, frame line `#8c8a83`,
  selection blue `#316ac5`, status bar `#ece9d8`, page white `#ffffff`.
- Type: DejaVu Sans 12px (a free Verdana relative).
- Layout: tab strip, then the nav toolbar with a large round Back button, then
  the address bar with favicon, padlock for https, then bookmarks, then page,
  then status bar. On phones: one compact toolbar (back, address, tab count,
  menu) and a tab switcher sheet.

## Fetch! (search)

- Color: white, dog-brown `#8a5a1c`, ball yellow `#f2c230`, link blue
  `#1a0dab`, visited purple `#660099`.
- Type: DejaVu Sans; logo in Anton.
- A centered logo with a cartoon dog and a single search box, results as a
  plain list with green URLs. It's the start page's search engine.

## Omnivore (SSO portal) and OmniMail

- Color: grape `#6a2bbf`, deep grape `#43167f`, mango `#ff8a00`, sky tint
  `#eef3fb`, line `#c7d3e8`.
- Type: PT Sans (stand-in for Trebuchet/Lucida Grande).
- Web 2.0: glossy pill buttons, "beta" badge on the logo, rounded tab nav,
  reflection under the logo. OmniMail is a three-pane webmail on desktop and a
  list-then-message flow on phones.

## Omnivore Bank

- Color: navy `#123a63`, brass `#d9c27a`, ledger cream `#faf8f1`, rule gray
  `#b9b4a6`, debit red `#a11d1d`.
- Type: Gelasio (Georgia-metric serif) for everything.
- A conservative portal: crest logo, a sign-in box with a security image,
  ledger tables with alternating rows, legal fine print at the bottom.

## BuxBonanza.biz

- Color: lemon `#ffe600`, fire-engine red `#e8001c`, royal blue `#1438d6`,
  lime `#7cff00`, hot pink `#ff2ea6`.
- Type: Anton for shouting, Comic Neue for everything else.
- Maximalist: starburst badges, marquee ticker of fake winners, a 468x60 banner
  slot, "as seen on TV", a member counter, a game grid of chunky bevelled
  tiles. This is where most of the boldness goes.

## b0tfarm.tk

- Color: black `#000000`, terminal green `#33ff33`, warning yellow `#ffff00`,
  link blue `#5c7cff`, blood red `#cc0000`.
- Type: VT323 for body, Silkscreen for buttons and headings.
- A Geocities-era warez page: tiled starfield, a visitor counter, "under
  construction" strip, an ASCII tractor, tables with `border=1`. Copy is all
  lowercase "u" and "ur".

## Minigames

Each game draws its own playfield inside BuxBonanza's game frame, like an
embedded Flash movie: a fixed-aspect stage with a title card, a "click to
play" overlay, and a big score readout in Press Start 2P.
