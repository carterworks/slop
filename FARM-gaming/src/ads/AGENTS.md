# src/ads: adding an ad

An ad is one folder: `src/ads/<id>/ad.tsx` (+ `ad.module.css`). It's picked up automatically by
every `<AdSlot format=...>` that matches one of its formats. Nothing else lists ads.

## Steps

1. `pnpm new:ad <id>` copies `_template/`.
2. Edit `ad.tsx`: `export default defineAd({ id, advertiser, href, formats, weight?, Ad })`.
   - `formats`: which IAB units it supports: `banner` 468x60, `leaderboard` 728x90,
     `skyscraper` 120x600, `box` 300x250, `popup` (fake pop-up window, 400x300), `preroll`
     (full-stage takeover before a BuxBonanza game, 600x400). The `Ad` component gets `format`
     and must fill 100% of the slot; use container units (`cqw`, `cqh`) for type and art so it
     scales down on phones.
   - `href`: any sim URL. A host that doesn't exist shows a parked-domain page, which is fine and
     often funny. Call `click()` to click through; you decide what's clickable.
3. `pnpm test` (the ads contract tests render every ad in every format it claims) and look at it
   in the gallery, which shows every format side by side:
   `node scripts/shoot.ts <outDir> member "pageinfo.wayfarer/ads?ad=<id>"` (or open
   http://pageinfo.wayfarer/ads in Wayfarer).

## What a good ad is

Early-2000s banner ads, the ones people remember: punch-the-monkey and shoot-the-duck
mini-games, fake Windows error dialogs ("Your computer may be infected!"), "You are the
1,000,000th visitor!", free smileys and cursors, spy cameras, mortgage rates with a dancing man,
"find your old classmates", free iPod offers, ringtones, chat-window bait, toolbars, "Are you
the 1,000,000th...". Each ad is its own fake company with its own voice and look. Parody the
formats; never use real brand names, logos or trademarks.

- Make them move: blinking, marching, wiggling, fake progress bars, cursors, mini-games. Use
  `motion/react`; under `prefers-reduced-motion` keep it static (`useReducedMotion()`). Nothing
  flashes more than 3 times a second.
- Draw everything with CSS and inline SVG. No image files, no emoji.
- 2006 type: Arial, Verdana, Tahoma, Impact (use `Anton`), Comic Sans (use `Comic Neue`),
  Times. Bevelled buttons, gradients, drop shadows, 1px borders.
- Never: hedging gags ("...Probably."), modern flat design, copy that sounds like 2024.
