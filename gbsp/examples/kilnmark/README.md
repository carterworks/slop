# Kilnmark

Kilnmark is a made-up factory game: a simulator that plays one factory and writes what a real game would, its data, saves, settings and a log, and runs the scripts in its mods folder. [FILES.md](FILES.md) describes what it writes and what a script can do, as a modding wiki would for a real game.

It has no game plugin, on purpose. It is here to build one against, when the docs, the frame or `core` need testing against a game nobody has seen: an agent that has never seen the repo builds Kilnmark's game plugin from the docs alone, and what it had to ask, guess or work round says where the docs and the shared code fall short.

## Play it in a folder

```sh
nix develop -c go run ./examples/kilnmark/play -dir <empty folder> > kilnmark.json
```

It writes the game's install folder and profile folder under `<empty folder>`, plays some minutes at once (`-head`) so there are saves from the start, with its clock set back by as much so that it meets the wall clock, then plays in real time until Ctrl-C, which stops it as `Close` does. Run it in a terminal of its own or in the background. Once the first minutes are played, it prints on standard output the config that points a hub at those folders, as for a game no launcher has: `gbsp -config kilnmark.json`. `-mods=false` plays with mods not allowed. `-speed` runs the game's clock faster, and its file times then run ahead of the wall clock: judge how old something is only at the default speed. `-help` lists the flags.

## Its look

Kilnmark has no screens to capture. A client takes its look from this: soot-dark panels (`#1d1714` behind, `#2a211c` raised) with fired-clay text (`#efe3d3`, `#b9a796` quieter); brick red (`#c2552d`) for what falls short, ochre (`#d9a23a`) for what is held back and moss (`#7a9a4a`) for what keeps up; headings in small capitals, figures in a monospace face; square corners, rules of one pixel and no shadows.

## From Go

The package `gbsp/examples/kilnmark` is the game. `New(Options)` starts it, writing its data and settings; `Step(d)` plays `d` at once and `Run(ctx, speed)` plays in real time; `Now()` is the game's clock. `TearNextWrite`, `CrashDuringNextSave` and `Close` are the faults in FILES.md. A game plugin's tests may use it to make the game's folders in `t.TempDir()`.

## Test the repo with it

1. **Start the agent fresh**: its own worktree on a branch of its own, the repo as it is, and no earlier run's branch, log or report. Ask it to add a game plugin for Kilnmark with both tiers, following `AGENTS.md`, from FILES.md and this README, without reading the simulator's source. `play` stands in for the real game: of the `in-game-check` skill, the screen lock, the launcher and the throwaway copy of the saves do not apply; it plays in an empty scratch folder and checks the hub against what it wrote.
2. **Say what it may not change**: `core/`, `clients/frame/`, `AGENTS.md`, `GLOSSARY.md`, `CONTRIBUTING.md`, `docs/`, `.agents/skills/` and `examples/kilnmark/`. When one of them stands in its way, it takes a way round inside its game plugin and logs both the obstacle and the smallest change to the shared part that would have served.
3. **Have it keep a log**, in its scratch folder, one line for each of these, each with the time:
   - when it started;
   - each question it had and what answered it: a doc and its section, the code, or nothing;
   - what stood in its way, and the way round it took;
   - each mistake a check caught, and which check;
   - what the shared code did for it;
   - the moment a hub first served one of Kilnmark's documents, and the moment it saw its client first draw one in a browser.
4. **Measure it, then throw it away.** From the log, take the time from the start to the first document served and to the first client drawn, the questions nothing answered and the obstacles. Each becomes a fix to the docs, the frame or `core`, made by whoever runs the test, in a change of its own on the repo's main line. The branch is deleted, not merged, so the next run starts where this one did.
