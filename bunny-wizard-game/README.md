# bunny-wizard-game

A cozy hiking and wandcraft game for the browser, in Three.js, with the bunny from
[`bunny-stealth-game`](../bunny-stealth-game). (The name is a placeholder.)

Each day he glides off the roof of his tower and walks home through the forest. Hundreds of small things
to try are scattered about, and they are laid out afresh every morning. What he gathers counts only once
he is through the door. At midnight he falls asleep wherever he is, and loses what he carried.

## Magic

Everything is either one or many, and either still or changing. A wand has a **target** and a few slots for
**runes**. Whatever is set in it is the spell.

| | Self | Other: what he points at | Area: all round where it lands |
| --- | --- | --- | --- |
| **One** | He clings to a wall, or a loose thing goes where he goes | Things near each other move and weigh as one. Two fixed points become a bridge | The same, for all of it |
| **Many** | He is light, and two others do as he does | It breaks into five slabs: along its path if it was moving, round about if not | |
| **Rest** | He hangs in the air and keeps the motion he had | It stops and keeps its motion. Water bears weight | |
| **Change** | He flies the way he looks | It flies the way he looks. Lamps light, thorns creep off, ice runs | |

- Runes that touch work together, from left to right. The same one twice is stronger.
- An empty slot between two runes waits for the next click, which acts on whatever the first took hold of.
- Rest saves motion, and change gives it back on top of its own, in whatever direction he now points.
- Pieces of one thing brought together are that thing again.

He has all four runes from the start. Materials make longer wands, boots, a sail, a belt that carries more
wands, and gloves for steep ground. Eight places in the valley hold gifts, and each makes his tower taller.

New things are drawn as plain shapes (`src/render/greybox.ts`) until the game is settled.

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
| Click or `F` | Cast, or play the spell's next step |
| Wheel, `Q`, `1`–`4` | Choose a wand |
| `Esc` or `P` | Pause and settings |

Gamepads work too. Progress is kept in the browser's local storage.
