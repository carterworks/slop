# Bot SDK (what player programs can call)

Bot programs are plain JavaScript run confined in [psychoscript](https://github.com/anomalyco/psychoscript).
They run on AutoTap instances. A program is a long-running loop; each `await see()` waits
for the instance's next poll (pollHz) and returns what the instance can perceive through
the **global AutoTap functions** you own. Everything the program does between two `see()`
calls happens "within that frame"; if it takes longer than the instance's cpuMs the
instance lags and the actions land late. Top-level await is allowed.

```js
// Hoppy Gap starter: flap when below the gap center
while (true) {
  const s = await see()
  if (s.phase === "ad") {
    if (s.ad?.closable) closeAd()
    continue
  }
  if (s.phase !== "game") continue
  if (s.bird && s.bird.y > s.gap.y + 2) tap()
}
```

## Always available (`sdk.core`)

| call                            | meaning                                                             |
| ------------------------------- | ------------------------------------------------------------------- |
| `await see()`                   | Next observation (below).                                           |
| `tap(name?)`                    | Press and release a button this frame (default: first game button). |
| `press(name)` / `release(name)` | Hold / let go of a button until changed.                            |
| `closeAd()`                     | Tap the ad's close button (misclick if it is not closable yet).     |
| `clickAd()`                     | Click through the ad (bonus pay, big suspicion).                    |
| `log(...values)`                | Line in the instance console (max 200 chars/line).                  |

## AutoTap functions (global, unlock observations for every instance)

| function id | name           | what it adds                                                            |
| ----------- | -------------- | ----------------------------------------------------------------------- |
| `cam.clip`  | Screen Peek    | `vision` fields, quantized to 4 units with ±1.5 noise                   |
| `cam.hd`    | DOM X-Ray      | `vision` fields, quantized to 0.5 with ±0.2 noise (best camera wins)    |
| `ocr`       | Text Reader    | `score`, and `ad: { left, closable }` while an ad is showing            |
| `imu`       | Motion Tracker | `motion` fields (exact velocities and speeds)                           |
| `humanizer` | Human Mouse    | Delays each press by 0–3 ticks and cuts robotic-rhythm suspicion to 30% |
| `overclock` | Turbo Mode     | Poll rate and CPU budget ×1.5 (poll rate capped at 60 Hz)               |

Without a camera a bot only sees `phase` and `t` and must play by rhythm. Functions are
owned once on the AutoTap dashboard and apply to every instance; there are no per-instance
modules.

## Unlocked by script upgrades

| feature       | calls                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `sdk.timing`  | `await wait(seconds)` skips polls until that much game time passed; `rng()` → seeded uniform [0,1)        |
| `sdk.storage` | `store.get(key)`, `store.set(key, json)`; per program, persisted in the save                              |
| `sdk.fleet`   | `fleet.post(json)` broadcast to bots running the same program; `fleet.inbox()` → messages since last call |

`Math.random()` works but is not seeded; use `rng()` for reproducible bots.

## Observation shape

```ts
{
  phase: "game" | "over" | "ad",
  t: number,                 // seconds since the phase began (0.1 s resolution)
  score?: number,            // Text Reader (ocr)
  ad?: { left: number, closable: boolean },   // Text Reader (ocr), only in phase "ad"
  ...gameFields              // Screen Peek / DOM X-Ray / Motion Tracker fields, only in phase "game"
}
```

Game fields per game are listed in `docs/design.md` (Games). Vision values are quantized
and noisy on Screen Peek. Missing functions → those fields are simply absent.

## Limits

- Source size ≤ `codeLimit` characters (script upgrades `code.*`).
- A program that throws or returns is "crashed" and shows the error; the instance keeps
  playing with no input. Re-deploy to restart.
- A program that does not call `see()` for 3 s of game time is killed by the watchdog.
- Running programs restart from the top when the extension/game is reloaded (use `store`
  to remember things). A powered-off instance keeps its bot suspended, also across reloads.
