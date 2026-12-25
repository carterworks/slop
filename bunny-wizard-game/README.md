# bunny-wizard-game

A cozy hiking and wandcraft game for the browser, in Three.js, with the bunny from
[`bunny-stealth-game`](../bunny-stealth-game). (The name is a placeholder.)

Each day he glides off the roof of his tower and walks home through the forest. Hundreds of small things
to try are scattered about, and they are laid out afresh every morning. What he gathers counts only once
he is through the door. At midnight he falls asleep wherever he is, and loses what he carried.

A wand holds a few runes, and whatever is set in it is the spell:

- **Forces** say what happens: push, pull, lift, bind, heat, chill, grow, swap. The same one twice is stronger.
- **Shapes** say to whom: *self* turns it on him, *field* makes it linger, *echo* repeats it. With no shape it is a bolt.

He starts with push, pull and self. Eight places in the valley teach the rest. Materials carve runes and
make bigger wands, boots, a sail, a belt that carries more wands, and gloves for steep ground.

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
| Click or `F` | Cast |
| Wheel, `Q`, `1`–`4` | Choose a wand |
| `Esc` or `P` | Pause and settings |

Gamepads work too. Progress is kept in the browser's local storage.
