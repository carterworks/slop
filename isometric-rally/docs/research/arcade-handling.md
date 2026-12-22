# Arcade handling: player driving, drift, touch steering, forgiveness

Findings for real player driving (replacing the autopilot). Units: m, s, m/s². Car ~4 m, gravity 13 m/s², view ~30 m across the short axis. Input plumbing (Pointer Events, zones, `pointercancel`, haptics) is already settled in [mobile-performance-and-controls.md](./mobile-performance-and-controls.md) §4 — this doc is the *feel* layer on top. Everything below is a pure `step(state, inputTargets, surface, dt)` at a fixed 120 Hz — deterministic, zero-allocation, Vitest-friendly; the autopilot should later drive the same step. Put all constants in one exported `HANDLING` table for live tuning.

## 1. Handling model

| Model | Verdict |
|---|---|
| Kinematic bicycle + scripted drift state | Cheap and readable but drift is canned — no momentum gameplay, counter-steer does nothing. Reject. |
| Slip-angle / tyre-force lite (car-space lateral grip) | **Use this.** Drift *emerges* (heading ≠ velocity), ~10 lines of maths, one scalar per axis, grip is the single tuning dial. It's Monster's model reduced to two forces per step ([Monster, *Car Physics for Games*](https://www.asawicki.info/Mirror/Car%20Physics%20for%20Games/Car%20Physics%20for%20Games.html)). |
| Velocity lerps toward heading | Reject for a drift game: it slaves travel to heading, so slip angle ≈ 0 always — a drift literally cannot be expressed. Fine for karts, fatal here. |

"Sliding mode when centripetal demand exceeds grip" is the standard arcade construction ([Game Developer: Implementing Racing Games](https://www.gamedeveloper.com/design/implementing-racing-games-an-intro-to-different-approaches-and-their-game-design-trade-offs)); believable-but-fun tuning of exactly this model is the subject of GDC talks ([Just Cause 4 vehicle physics](https://gdcvault.com/play/1026035/Vehicle-Physics-and-Tire-Dynamics)).

```ts
fwd, right = heading basis            // pick repo convention; keep consistent
vf = v·fwd;  vl = v·right             // forward / lateral speed
α  = atan2(vl, max(vf, 4))            // signed slip angle (sideslip β in Monster)
ω  = s_eff · ω0/(1 + vf/vk) · (drift ? 1.25 : 1) · (air ? 0.3 : 1)
θ += ω·dt                            // heading yaws freely; v does NOT rotate with it
g  = drift ? 2.6 : gBase(surface)    // s⁻¹: road 7, shoulder 5, deep dirt 2.8, air 0.15
vl *= exp(−g·dt)                     // lateral grip scrubs sideways velocity
vf += throttle · 12·(1 − vf/vmax) · dt
vf −= 0.12·g·|vl|·dt                 // scrub drag (small: drifts stay fast)
v = fwd·vf + right·vl;  p += v·dt    // airborne: vz −= 13·dt, no throttle accel
```

Drift state is hysteretic: **enter** at |α| > 8° (vf > 9), **exit** at |α| < 4° or vf < 5, grip easing back to base over 0.5 s (never a snap).

| Parameter | Value |
|---|---|
| Top speed road / shoulder / deep | 24 / 21 / 15 m/s (crosses the 30 m view in ~1.3 s) |
| Accel a₀ | 12 m/s² saturating (0→18 in ~2.4 s, 0→23 in ~6 s) |
| Coast drag | 0.35 s⁻¹ exp |
| Yaw ω₀ / vk | 3.2 rad/s / 9 m/s → turn radius ~1.3 m at crawl, ~27 m at top speed, ~22 m drifting |
| Grip gBase | road 7, shoulder 5, deep 2.8, air 0.15 s⁻¹ |
| Drift grip / entry / exit | 2.6 s⁻¹ / 8° / 4° hysteresis |
| Steady drift angle | ~15–25° at vf 18 (`α ≈ atan(ω/g)`) — the readable sweet spot |

## 2. Drift with throttle + steer only

Entry, ranked (all three documented in Ridge Racer, which has no handbrake turn either — drift = lift off or brake-tap mid-corner, then power back on; [Ridge Racer drift wiki](https://ridgeracer.fandom.com/wiki/Drifting), [R4 guide](https://www.speedrun.com/rrt4/guides/0k29s)):
1. **Flick:** |s| > 0.85 at vf > 10 → grip snaps to 3.0 over 0.15 s (steer-hard-at-speed).
2. **Lift-off oversteer:** throttle released while turning (|s| > 0.4, vf > 12) → g ×0.5 for 0.3 s. Gentle, always available mid-corner.
3. **Power-on:** throttle from low speed on shoulder/gravel (g 5) drifts out of slow corners for free.

Hold and exit — this is Criterion's assist taxonomy, verbatim from their Need for Speed drift work ([Vehicle Feel Masterclass transcript](https://gameindustrylibrary.com/documents/vehicle-feel-masterclass-balancing-arcade-accessibility-with-simulation-depth)):
- **Driver assist (the key one):** while drifting, re-centre steering so *zero input holds the current drift angle* — "absolutely key for a controllable drift". Concretely: `s_eff = s + clamp(1.8·α_signed, ±0.4)`, which also means a touch player who just parks their finger gets a stable drift.
- **Physical assist:** tiny scrub coefficient (0.12) + throttle authority while sliding ≈ net speed-neutral drifts, matching Criterion's "reapply the friction force along velocity".
- **Fade, never switch:** assists ease in/out over ~0.3 s; binary mode changes are visible and feel fake.
- **Exit:** ease steer → assist trims α down to 4° → grip eases back over 0.5 s. No snap-back (the #1 bad-drift complaint; SuperTuxKart deliberately gives the same realign delay, and its lead dev defends it — [STK forum](https://forum.supertuxkart.net/showthread.php?mode=threaded&pid=600&tid=218)).

Touch controllability test for the suite: mid-drift at vf 18 with all input released, the car must settle into a stable ~25 m radius loop, not spin. Spin-out only past α 45°; below vf 5, auto-align heading to v.

## 3. Touch steering

Relative drag from touch-down (already chosen in perf doc §4) is confirmed correct by the one-thumb drift canon: Thumb Drift ships auto-accelerate + swipe-to-steer and TouchArcade calls it "a simpler, more tactile way to steer" ([review](https://toucharcade.com/2016/03/03/thumb-drift-review-slip-slidin-away/)). Binary halves would kill analog drift trim. Feel numbers: dead zone 8 CSS px, full lock at ±72 CSS px (~12 mm), sensitivity slider 0.6–1.6 (Thumb Drift's iPad lesson: one fixed gain fails across screen sizes), steer smoothing τ 60 ms in, **40 ms return-to-centre** (faster exit than entry keeps drift exits crisp).

**The isometric question — steer car-relative (yaw), never screen-relative.** Three reasons:
1. A drift *is* heading ≠ velocity; any scheme that steers the velocity vector cannot express it.
2. The dimetric camera is a rotation + positive scale of the ground plane (no mirroring), so **a clockwise yaw is a clockwise rotation on screen at every heading, including driving "down" the screen**. "Drag right = nose swings right on screen" has no special case. Add a unit test asserting the camera matrix preserves rotation sense.
3. Every top-down precedent steers the car's yaw (RC Pro-Am → art of rally → Thumb Drift). Casu: the zoomed-out camera *is* the co-driver — "having it all zoomed out, being able to see everything, that's like the core of the game" ([Jalopnik/DustinEden interview](https://www.jalopnik.com/how-a-small-change-in-camera-angle-completely-transform-1849152549/)).

Readability aids that teach car-relative in seconds: strong front/rear asymmetry (hero car keyline — already), rear-wheel drift smoke rendering the velocity vector, contact shadow oriented to heading (`pipeline.setBlob` — already). First-run hint text is enough onboarding. (Mapping reasoning is ours; no primary source addresses isometric steering directly.)

## 4. Jumps and landings

- Launch from kicker geometry: `vz = vf · ramp slope`; no special input, no air throttle accel (prevents air-speed abuse).
- Air: yaw ×0.3 (slow twist), grip 0.15, heading damps toward v at 0.6 rad/s; when a road point lies within 6 m of the predicted touchdown, blend 50% toward road tangent. Landing assist is exactly the "readable and controllable at high speed" problem the Galactic Racer GDC session frames ([GDC 2026](https://schedule.gdconf.com/session/delivering-the-fantasy-of-speed-in-a-galaxy-far-far-away-spectacle-and-control-at-1000kmh/922092)).
- Landing outcome: slip < 10° → keep speed +3% ("clean"); 10–25° → neutral; > 25° → vf ×0.8 and g ×0.5 for 0.4 s (sloppy). Hard landing (|vz| > 8): 45 ms hit-stop + 2 cel px thump.
- Post-landing 0.2 s: snap car height to road (never catch a lip).

## 5. Forgiveness

- The 1.5 m shoulder is a **drift zone by design** (grip 5, vmax 21): running half-off is a racing line, not a punish.
- Deep off-road is drag, not walls: vmax 15 + 3.5 m/s² drag. Auto-reset: off > 2.5 s or |v| < 1 for 2 s → 0.3 s fade → road centre at nearest spline point, θ = tangent, v = 8 m/s, 1 s collision ghost. No reverse input — reset is cheaper than a reverse gear on touch. Trackmania keeps velocity on respawn for the same "never stall the fun" reason ([Nadeo interview](https://news.ubisoft.com/en-us/article/2TT6868Gzx9dZpbqOVXCJn/trackmania-nations-remake-revealed)).
- Props, two tiers: small smashables (burst VFX, vf ×0.9, 20 ms hit-stop); big trees/rocks = circle colliders — push out along the normal, kill 80% of normal velocity, keep 60% tangential, 0.3 s grip flash, shake 1 cel px. Never a full stop or auto-spin; head-on costs ~half speed, glancing costs nothing.
- Anti-tank-slap: the drift assist doubles as a yaw damper (Casu notes beginners overcorrect into ditches; Traxion's art-of-rally podcast describes exactly this failure). Fade it, don't switch it.
- Lap validity: sector checkpoints flag a cut; no fences, no mid-run punishment ([Trackmania: checkpoints, not fences](https://hayao.dev/docs/codex/anchor-trackmania)).

## 6. First-playable structure (ranked by value/cost)

1. **Time trial + medals** (bronze/silver/gold ≈ par ×115/100/90%) — the whole retention engine ([Trackmania: one-more-run](https://tparkergames.substack.com/p/trackmania-and-the-one-more-run-feeling)).
2. **Ghost replay**: gold-medal ghost as target *and* silent teacher (record state at 10 Hz, lerp playback; non-colliding).
3. **Instant restart**: one tap / R key, ≤0.5 s fade, countdown ≤1.5 s. "The restart is a load-bearing structure" — retry cost near zero is what licenses hard lines.
4. **Drift score, banked on exit**: drift seconds × speed band × chain multiplier (×1–5), lost on spin/off-road/sloppy landing. Absolute Drift proves minimalist drift scoring carries a whole game.
5. **Splits** at sector thirds with ±delta tick.

Minimal loop: pick track → 3-2-1 → one flying lap vs gold ghost → medal + PB saved → full retry cycle < 4 s. Nothing else for v1.

## 7. Juice, fixed camera

Never rotate the camera. Feel comes from position, zoom and time:

- **Lookahead**: camera target = car pos + clamp(v·0.35 s, 10 m), damped ~3 s⁻¹ — shows the corner you're about to drift into.
- **Speed zoom** (ortho substitute for FOV): scale 1.0 at rest → 0.94 at vmax, damped; **punch-in 3% over 80 ms** on drift entry.
- **Hit-stop**: 45 ms on hard landings, 20 ms on prop smash, 60 ms freeze-frame on a gold-medal finish.
- **Shake**: Perlin, 1–2 cel px cap (the print pass is already grainy; more reads as noise). Landing thump = single 90 ms decay.
- No screen-space speed lines — at 270 px they'd just occlude; dust plume + world-anchored paper grain already sell motion. SFX words per AGENTS spec: SKREEE on drift entry, WHAM on prop smash.

Canon: screenshake/hit-stop as feedback ([Nijman, *The Art of Screenshake*, GDC 2013](https://www.gdcvault.com/play/1020572/The-Art-of-Screenshake-); [Jonasson & Purho, *Juice It or Lose It*](http://www.juice-it-or-lose-it.com/); Swink, *Game Feel*, 2009) — and Criterion's rule: feedback must let the player *tell they're doing better*, which drift scores and split deltas provide.

---

### Tuning-order note

Casu: "there are so many parameters… trying to fix one behaviour usually affects other parts… keep a high-level view" ([GamingBolt interview](https://gamingbolt.com/art-of-rally-interview-art-style-development-and-more)). Tune in this order, one dial at a time: top speed/accel → grip ladders → drift entry assists → landing assists → juice.

### Sources

- [Monster, *Car Physics for Games* (mirror)](https://www.asawicki.info/Mirror/Car%20Physics%20for%20Games/Car%20Physics%20for%20Games.html) — slip angle, sideslip β, cornering force model.
- [Vehicle Feel Masterclass (Criterion), transcript](https://gameindustrylibrary.com/documents/vehicle-feel-masterclass-balancing-arcade-accessibility-with-simulation-depth) — the five drift-assist categories, fade-don't-switch.
- [Game Developer, *Implementing Racing Games*](https://www.gamedeveloper.com/design/implementing-racing-games-an-intro-to-different-approaches-and-their-game-design-trade-offs) — arcade-vs-sim trade-offs, sliding-mode threshold.
- [Ridge Racer drift mechanics (wiki + R4 speedrun guide)](https://ridgeracer.fandom.com/wiki/Drifting) — no-handbrake drift entry canon.
- [SuperTuxKart FAQ + `Skidding` source](https://supertuxkart.net/FAQ) — drift state machine, visual-vs-physical yaw split, realign delay rationale.
- [TouchArcade, *Thumb Drift* review](https://toucharcade.com/2016/03/03/thumb-drift-review-slip-slidin-away/) — one-thumb drift steering, sensitivity slider.
- [GamingBolt / Jalopnik interviews with Dune Casu (art of rally)](https://gamingbolt.com/art-of-rally-interview-art-style-development-and-more) — tuning philosophy, zoomed-out camera as co-driver.
- [Trackmania: one-more-run analysis + Nadeo interview](https://tparkergames.substack.com/p/trackmania-and-the-one-more-run-feeling) — medals, ghosts, instant restart.
- [GDC Vault: vehicle physics talks (Just Cause 4, Saints Row)](https://gdcvault.com/play/1026035/Vehicle-Physics-and-Tire-Dynamics) — believability/fun balance.
- Nijman, *The Art of Screenshake* (GDC 2013); Jonasson & Purho, *Juice It or Lose It* (2012); Swink, *Game Feel* (2009).
