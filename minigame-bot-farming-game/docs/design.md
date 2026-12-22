# Click Farm — game design

The whole game is a fake web browser. You sign up for email, get pulled into a
get-paid-to-play arcade, cash out to a bank, and eventually buy an extension that runs
the whole thing for you. Tone: deadpan parody, one site at a time. IDs in this document
are stable (`dev_1`, `cam.clip`); the fiction is in `docs/story.md`.

All numbers here are starting points; `packages/sim/test/balance.test.ts` pins pacing.

## Two balances

| balance                  | where it comes from                        | what it buys                                                         |
| ------------------------ | ------------------------------------------ | -------------------------------------------------------------------- |
| `siteBalance` (PlayCash) | every completed ad                         | games, PlayCash VIP tiers                                            |
| `cash` (Neighborly Bank) | cashing out PlayCash (5% fee, min $2, 3 s) | AutoTap functions, instance plans, script tiers, proxies, identities |

A naked ad payout is not spendable on AutoTap; it has to be cashed out. Cashing out is
the loop's reason to exist, and the bank is the balance `GameView.cash` reports.

## Loop of one instance

`playing` → round ends → `over` (60 ticks, death animation) → `ad` → close → `playing`
(new round).

- Ad duration is drawn per ad from {5, 10, 15} s. After `durationTicks` the ad becomes
  `closable`. Closing it (`closeAd`) completes the impression and pays into PlayCash.
- If nobody closes a closable ad for 10 s it auto-dismisses: paid at 50%.
- `closeAd` before closable = misclick: counts as a click-through: +3 suspicion, ad continues.
- `clickAd` at any time = deliberate click-through: pays +150% of the impression value
  (CPC bonus) and adds +8 suspicion.
- The personal tab ("Your tab") is controlled by the human: same flow, keyboard/pointer.

## Payout of one completed ad

```
value   = BASE_AD_VALUE(3.00) * game.adMultiplier * vip.multiplier * quality
quality = durationFactor * (0.6 + 0.4 * scoreFactor)
durationFactor = clamp(sessionSeconds / 20, 0.1, 1)
scoreFactor    = clamp(score / game.goodScore, 0, 1)
```

Sessions shorter than 2 s are "invalid traffic": the ad is rejected (unpaid) and adds
suspicion. A suspended instance's ads are always rejected.

## Suspicion (per instance, 0..100)

Added when a session ends (or an ad event happens), multiplied by the VIP tier's
`strictness`:

| signal                                                                                   | amount                     |
| ---------------------------------------------------------------------------------------- | -------------------------- |
| session < 2 s                                                                            | +8                         |
| session < 5 s                                                                            | +3                         |
| robotic rhythm: ≥ 6 presses and coefficient of variation of inter-press intervals < 0.08 | +4 (×0.3 with Human Mouse) |
| misclick on ad                                                                           | +3                         |
| `clickAd`                                                                                | +8                         |
| IP crowding: instance index beyond `ipCapacity`                                          | +2 per session             |

Decay: −1 per 10 s of game time, never below 0. Decay keeps running while an instance is
powered off — "going dark" is a legitimate way to cool one down, paid for by the earnings
it loses while off. At 100 the instance's PlayCash account is `flagged` (suspended): it
earns nothing until `resetDevice` (a burner identity, cost `max(2, 10% of instance price)`,
takes 30 s, suspicion set to 20). The personal tab never gains suspicion.

Trust & Safety emails a warning at 60 and 85 (one per instance per threshold, rate-limited
to one warning per 30 s), then a suspension notice. The first suspension triggers a
one-time FreshFace IDs spam.

## Instances (AutoTap)

AutoTap only exists after the extension is installed. Before that the plan allows 0
instances; the free plan allows 1, and plan upgrades raise it.

| id       | name           | price | currency | pollHz | cpuMs |
| -------- | -------------- | ----- | -------- | ------ | ----- |
| personal | Your tab       | —     | —        | —      | —     |
| burner   | Background Tab | 8     | bank     | 10     | 1     |
| refurb   | Headless Tab   | 30    | bank     | 20     | 2     |
| devboard | Cloud VM       | 150   | bank     | 30     | 3     |
| rackpro  | GPU Rig        | 800   | bank     | 60     | 4     |

Selling refunds 50% of the price. Buttons a bot holds persist between polls (so pollHz is
reaction speed).

## Global functions (bought once, apply to every instance)

| id        | name           | price | effect                                                                                   |
| --------- | -------------- | ----- | ---------------------------------------------------------------------------------------- |
| cam.clip  | Screen Peek    | 10    | `vision` channel; positions/sizes (x, y, w, h) quantized to 4 units + uniform noise ±1.5 |
| cam.hd    | DOM X-Ray      | 120   | `vision` channel, quantized to 0.5 + noise ±0.2 (best camera wins)                       |
| ocr       | Text Reader    | 40    | text channel: `score`, `ad.left` (seconds), `ad.closable`                                |
| imu       | Motion Tracker | 90    | `motion` channel (velocities, speeds) — exact                                            |
| humanizer | Human Mouse    | 70    | each press delayed 0–3 ticks at random; rhythm suspicion ×0.3                            |
| overclock | Turbo Mode     | 200   | pollHz ×1.5 (max 60), cpuMs ×1.5                                                         |

Without Screen Peek or DOM X-Ray a bot only sees `phase` and `t` and must play by rhythm.

Buying a function does not restart bots (observations pick it up on the next poll). Buying
an `sdk.*` script upgrade restarts every bot so new SDK calls bind.

## Games (bought with PlayCash balance)

| id    | name         | price | adMultiplier | goodScore | buttons     |
| ----- | ------------ | ----- | ------------ | --------- | ----------- |
| hop   | Hoppy Gap    | free  | 1.0          | 15        | tap         |
| stack | Stackwise    | 25    | 1.5          | 20        | tap         |
| lanes | Lane Panic   | 120   | 2.2          | 40        | left, right |
| catch | Coin Drizzle | 600   | 3.5          | 30        | left, right |

Mechanics (90 × 160 virtual screen, 60 ticks/s):

- **hop** — one-button flyer. Bird at x=22, gravity ~0.045/tick², flap sets vy ≈ −1.35.
  Gates scroll left (speed 0.55 → 0.9), gap height 46 → 34. Score +1 per gate passed;
  hitting a gate, floor or ceiling ends the round. vision: `bird {x,y}`, `gap {x,y,h}` (next
  gate, y = gap center), `gates [{x,y,h}]` (next 3). motion: `bird {vy}`, `speed`.
- **stack** — timing tower. A block slides left/right above the tower (speed grows per
  level); tap drops it; the overhang is cut off; a drop within 1 unit is "perfect"
  (keeps width, +1 bonus streak); width ≤ 0 ends the round. Score = blocks placed.
  vision: `block {x,w}`, `top {x,w}`, `level`. motion: `block {vx}`.
- **lanes** — 3-lane dodger. Player car at bottom in lane 0..2; `left`/`right` edges move
  one lane (12-tick slide). Obstacles spawn in 1–2 lanes per row (only 1 above score 16, and never a row the car cannot reach in time), speed grows. Score +1
  per row passed. vision: `lane`, `rows [{y, lanes:[bool,bool,bool]}]` (next 4, true = blocked).
  motion: `speed`.
- **catch** — paddle catcher. Holding `left`/`right` moves the paddle (1.8 units/tick).
  Coins and bombs fall at mixed speeds. Coin +1; bomb ends the round; 3 missed coins end
  it. vision: `paddle {x,w}`, `items [{x,y,kind}]` (kind "coin"|"bomb", up to 6 nearest),
  `misses`. motion: `items[].vy` merged by index.

## Upgrades

| id            | category | currency | price | effect                                                     | requires     |
| ------------- | -------- | -------- | ----- | ---------------------------------------------------------- | ------------ |
| cam.clip      | function | bank     | 10    | Screen Peek (vision, coarse)                               |              |
| cam.hd        | function | bank     | 120   | DOM X-Ray (vision, precise)                                |              |
| ocr           | function | bank     | 40    | Text Reader (score, ad countdown)                          |              |
| imu           | function | bank     | 90    | Motion Tracker (exact velocities)                          |              |
| humanizer     | function | bank     | 70    | Human Mouse (press jitter, rhythm ×0.3)                    |              |
| overclock     | function | bank     | 200   | Turbo Mode (pollHz ×1.5, cpuMs ×1.5)                       |              |
| rack.2        | plan     | bank     | 40    | concurrent instances 1 → 3                                 |              |
| rack.3        | plan     | bank     | 300   | → 8                                                        | rack.2       |
| rack.4        | plan     | bank     | 2500  | → 20                                                       | rack.3       |
| rack.5        | plan     | bank     | 20000 | → 48                                                       | rack.4       |
| code.2        | script   | bank     | 15    | codeLimit 600 → 2000 chars                                 |              |
| code.3        | script   | bank     | 120   | → 6000                                                     | code.2       |
| code.4        | script   | bank     | 1000  | → 30000                                                    | code.3       |
| sdk.timing    | script   | bank     | 10    | `wait(n)`, `rng()`                                         |              |
| sdk.storage   | script   | bank     | 200   | `store.get/set` (persisted per program, survives restarts) |              |
| sdk.fleet     | script   | bank     | 1500  | `fleet.post/inbox` messages between bots                   | sdk.storage  |
| proxy.1       | proxy    | bank     | 80    | ipCapacity 3 → 8                                           |              |
| proxy.2       | proxy    | bank     | 900   | → 20                                                       | proxy.1      |
| proxy.3       | proxy    | bank     | 8000  | → 60                                                       | proxy.2      |
| network.plus  | vip      | site     | 250   | PlayCash VIP Silver: ×1.6 value, ×1.3 strictness           |              |
| network.prime | vip      | site     | 4000  | PlayCash VIP Gold: ×3 value, ×1.7 strictness               | network.plus |

Default VIP tier "OpenBid": ×1 value, ×1 strictness. The best owned tier is used.

## Story beats and milestone emails

`docs/story.md` owns the beats. The sim implements them in `packages/sim/src/farm/story/`:
tick-based delays (8 s spam, 20 s growthhacks, 2 min AutoTap tips), cash-out receipts,
Trust & Safety warnings/suspensions, FreshFace spam, new-game launch emails, VIP invites,
the bank's $10k deposit review and the $1M acquisition offer. The inbox is newest-first;
links carry a fake site id (`zoomail`, `playcash`, `bank`, `autotap-shop`, `autotap`) plus
an optional path.

## Pacing targets (asserted headlessly)

- A human-like manual player can cash out for the first time within 4 game-minutes
  (measured: ~1.5 min) and install the extension within 5 (measured: ~1.9 min).
- The reference scripted strategy (`packages/sim/test/strategies/reference.ts`) reaches
  $1,000 lifetime within 50 game-minutes (measured: ~$1,350 at 45 min) and owns all four
  games by 120 minutes (measured: all four by ~60 min).
