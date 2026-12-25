# bunny-wizard-game

A cozy hiking and spellcraft game for the browser, in Three.js. The bunny from
[`bunny-stealth-game`](../bunny-stealth-game) has retired, bought a short stone tower in a forgotten
valley, and means to reach the moon. (The name is a placeholder.)

Each day he brews what he can, leaps off the roof, glides as far as he can, and walks home through the
forest gathering things for the next brew. Any two of the five materials make one of ten spells. Eight
places in the valley, the snow and the desert beyond the pass each hold a moonstone behind something a
spell can solve. Every moonstone rounds out the moon, adds a storey to the tower and carries him farther.
There is nothing to fight and nothing to lose.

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
| `E` | Gather, brew, climb, sleep |
| Click or `F` | Cast |
| Wheel, `Q`, `1`–`9` | Choose a spell |
| `Tab` | Satchel and journal |
| Hold `H` | Doze off and wake at home |
| `Esc` or `P` | Pause and settings |

Gamepads work too. The journey is kept in the browser's local storage.
