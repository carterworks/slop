# bunny-wizard-game

A cozy hiking and wandcraft game for the browser, in Three.js and WebGPU, with the bunny from
[`bunny-stealth-game`](../bunny-stealth-game). (The name is a placeholder.)

Each day he glides off the roof of his tower and walks home through the forest. Out there stand three great
**stones**, each with a rune inside and a pillar of light over it. They will not go in a bag. He has to roll,
throw, float or ride one home, up the sunken lane to his door, and then the rune is his. One left out
overnight stays where it lies. Hundreds of small things
to try are scattered about, and they are laid out afresh every morning. What he gathers counts only once
he is through the door. At midnight he falls asleep wherever he is, and loses what he carried.

## Magic

Left click casts on what he looks at, and right click on himself. A quick click goes forward. Held, it brings
out an arrow, and the mouse turns that instead of his head: up is away, then overhead, then back at him.

A wand holds a few **runes**, in four pairs of opposites. Each pair turns one dial. The same rune twice turns
it twice as far, opposites undo each other, and the order makes no difference. What a dial does is up to
whatever it is turned on:

| | Stone, crates | Plants | Water | Fog, which is any empty air | Himself |
| --- | --- | --- | --- | --- | --- |
| **Push** | Flies that way | Snaps, if brittle | A wave | A gust | Flies that way |
| **Pull** | Things that way come to it, him too | He comes to it | | | Things that way come to him |
| **Speed** | Its time runs fast | Grows that way | A current | Wind | Quick |
| **Slow** | Its time all but stops, and it keeps its motion | | | | The same |
| **Heat** | Glows and lights things. Twice, it slumps. Crates burn | Burns | Steam, which lifts | Warm air, which lifts | Burns what he touches |
| **Cool** | Cracks if it was hot. In water it makes ice | Brittle | A floe | Rain. Twice, a block of ice | Walks on water |
| **Heavy** | Presses plates, and falls that way | Thick | Parts | Rain | The same, and walks the bed |
| **Light** | Floats. Twice, it rises | | | | Leaps high |

- Heavy falls straight down, and Pull points at him, unless he turns the arrow.
- Pushing something slowed adds to the motion it kept, and turns all of it the new way.
- Heat with speed is ash in a moment. Cool, cool and light is a step of ice that hangs in the air.

Each stone is already under the spell of its rune, so he meets it before he owns it. Light drifts. Hot skips over
water on its own steam. Slow keeps its motion, so that pushes add up, and he can ride it. Cool skates, and
freezes the water it comes to. Speed will not lie still, and Heavy will hardly move. Once he knows every rune,
the stones are under two spells at once and hold rarer things.

He starts with Push and Pull. He can throw himself once for each landing, and moving air gives out some way above
the ground, so there is no flying all the way home. Materials make longer wands, boots, a sail, a belt that carries more
wands, and gloves for steep ground. Eight places in the valley hold gifts, and each makes his tower taller.

Everything loose, grown or laid out for the day is drawn by `src/render/things.ts`, from the models in `src/render/stuff.ts`.

The scanned surfaces and models in `public/scans` are from [Poly Haven](https://polyhaven.com) and
[ambientCG](https://ambientcg.com) and are CC0.

Run everything in `nix develop`:

```sh
pnpm install
pnpm dev     # http://localhost:5290
pnpm test
pnpm build
```

| Key | |
| --- | --- |
| `W A S D`, mouse | Walk and look; steer in the air |
| `Shift` | Hurry |
| `Space` | Jump. Again in the air, or held, opens the glider |
| `E` | Gather, open, craft, climb, sleep |
| Left click or `F` | Cast on what he looks at. Hold to aim |
| Right click or `R` | Cast on himself. Hold to aim |
| Wheel, `Q`, `1`–`4` | Choose a wand |
| `Esc` or `P` | Pause and settings |

Gamepads work too. Progress is kept in the browser's local storage.
