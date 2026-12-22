# Files written by the simulated demo game

This is the contract between `games/demo/sim` (a simulated small game, "Harbour Courier", set in the fictional town of Brindle Quay) and anything that reads the files it leaves. A reader must work from this document and the files, not from the simulator's code, as a game plugin works from a real game's files. It says what one sample of each file cannot: what the values mean, when each file is written and how, and what can go wrong.

The game has three roots:

| Name | Meaning | Where |
|---|---|---|
| install | the game's install folder | chosen by whoever runs the simulator (`Options.Install`) |
| saves | the folder holding one subfolder per save | `Options.Saves` |
| profile | the parent folder of saves | `dirname(saves)` |

A hub reads install from the game's `core.Folders.Install` and profile from its `core.Folders.Profile`. Saves are always in `profile/saves`, so whoever runs the simulator for a hub sets `Options.Saves` to `<profile>/saves`. Paths below are relative to the root named in the heading.

## Conventions

- x grows east and z grows north, in metres. `map.json` gives the world's bounds.
- A heading is degrees clockwise from north (+z), in [0, 360).
- Positions and headings are rounded to 0.01.
- Time is simulated time. A file's modification time is the simulated time of its last write, so a reader judging staleness by age sees the game's clock; it is the wall clock only when the simulator was started without `Options.Start`.

## install/adapter/ (written by the adapter, live)

Each file is written through a temporary file (`<name>.tmp`) and a rename, so a reader never sees half of one, except when a fault is injected (see [Faults](#faults)).

### state.json

Rewritten once per simulated second, from the first second until the game closes.

```json
{"players":[{"name":"Wren","local":true,"x":506.3,"z":358.12,"heading":274.09},
            {"name":"Marl","x":635.62,"z":369.52,"heading":38.66}],
 "vehicles":[{"name":"Ferry","x":465.22,"z":60.47,"heading":91.56}],
 "found":215,
 "rendering":false,
 "map":{"version":"r1","minX":0,"minZ":0,"maxX":1024,"maxZ":1024,"maxZoom":2}}
```

- `players[]`: the first is the local player, the courier, and only it has `local`, `true`; the field is absent for others.
- `found`: a bitmask. Bit i is set once the courier has reached place i of `places.json`; bit 0 is set from the start.
- `rendering` is `true`, and `map` null, until the game has rendered its map; `map` is then the same object as `map.json`.

### places.json

Written once, when the game starts: an array of places with an `id`, a `name`, `x` and `z`. A place's index in the array is its bit in `found`.

### map.json and tiles/

The game renders its own map 5 simulated seconds after it starts: it writes the tiles, then `map.json`, then a `state.json` carrying the map.

- `version` is `r<N>`, and changes on every render without repeating: N is one more than the N of the `map.json` found on disk when the game started.
- Tiles are `tiles/{z}/{x}/{y}.png`, 256-pixel squares, for zoom 0 to `maxZoom`. Zoom z has 2^z by 2^z tiles; x counts from the west edge and y from the north edge, so tile 0/0/0 is the whole world with north at the top.
- On start, if `map.json` and `tiles/` both exist, the game keeps that map and does not render again, and `state.json` carries it from the first second. If `tiles/` is missing, it renders again with a new `version`.

## saves/ (written by the game itself, no adapter involved)

One folder per save, each holding two files written in place, not through a rename: first `metadata.json`, then `save.dat`.

| Folder | Written | Notes |
|---|---|---|
| `OldRun-Final` | once, at start | An earlier, finished playthrough with another `playthrough` id: every quest succeeded, the mod's too, and nothing is tracked. Its files are dated 30 days before the start. |
| `AutoSave-1` to `AutoSave-3` | every P seconds, the autosave period: 120 unless a settings file changes it | The slot is `(seconds / P) mod 3 + 1`, so the slots rotate 2, 3, 1, 2, … |
| `QuickSave` | every 200 s | Overwritten in place. |
| `ManualSave-1` to `ManualSave-3` | every 300 s | Save n, counting from 1, goes in slot `(n - 1) mod 3 + 1`. |

Saves due in the same second share a modification time. Among them the manual save is the newest, then the quick save, then the autosave. Two saves of the same kind never share a modification time.

### metadata.json

```json
{"name":"Autosave","playthrough":"3dcb935a","x":506.3,"z":358.12,"level":3,
 "playSeconds":600,"tracked":"parcel_3/receipt","saved":"2031-05-04T09:10:00Z"}
```

- `name` is `Autosave`, `Quick save` or `Manual save <n>`.
- `playthrough` is the same in every save of a run.
- `x`, `z` are the courier's position.
- `level` is 1 plus the number of finished parcel quests.
- `playSeconds` is simulated seconds played in this playthrough.
- `tracked` is the [journal path](#journal-paths) of the tracked objective, or `""` when nothing is tracked.
- `saved` is the simulated time of the save, in RFC 3339, in the zone of the start time.

### save.dat

The quest journal: binary, little-endian. A 16-byte header, then N records of 16 bytes, so a complete file is exactly 16 + 16 × N bytes; a shorter one was cut short by a crash.

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | magic, the ASCII bytes `HRBR` |
| 4 | 2 | version, `u16`: 1 |
| 6 | 2 | zero |
| 8 | 4 | record count N, `u32` |
| 12 | 4 | the [hash](#the-path-hash) of `tracked`, `u32`, or 0 when nothing is tracked |

Each record:

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | the hash of a journal path, `u32` |
| 4 | 1 | state: 0 inactive, 1 active, 2 succeeded, 3 failed |
| 5 | 3 | zero |
| 8 | 8 | `i64`, Unix seconds of the last change of state; 0 while inactive |

Records come in journal order: for each quest, the quest's own path, then its objectives'; the base journal first, then the quests mods add.

The courier takes the parcel quests in order. A parcel quest becomes active together with its first objective; each objective becomes active when the one before it succeeds, and succeeds when the courier reaches its place; the quest succeeds with its last objective. The mod's quest becomes active, with its objective, 180 s after the start.

### The path hash

32-bit FNV-1a over the path's UTF-8 bytes: start at 0x811c9dc5; for each byte, XOR it in, then multiply by 0x01000193 modulo 2^32.

### Journal paths

A path is the ids from the quest down to the entry, joined with `/`: a quest is `parcel_2`, one of its objectives `parcel_2/deliver`. The hash is of that exact string.

## install/data/ (the game's data)

### journal.json

The base journal:

```json
{"quests":[{"id":"parcel_1","key":"parcel_1.title","type":"main",
  "objectives":[{"id":"collect","key":"parcel_1.collect"},
                {"id":"deliver","key":"parcel_1.deliver"},
                {"id":"receipt","key":"parcel_1.receipt","optional":true}]}, ...]}
```

- A quest's `type` is `main`, `delivery` or, for a mod's quest, `side`.
- `optional` and `counterTotal` (a positive integer, on an objective that counts toward a total) are absent when they do not apply.
- `key`s are text keys into the localisation tables. Which places a parcel visits depends on the seed: the journal has no place ids, and only the texts name places.

### localization/<language>.json

One table per language, `en-us.json` and `de-de.json` (an invented, simple German): `{"language": …, "entries": {<text key>: <text>}}`, covering every key in `journal.json`. A mod's keys are in the mod's own file.

## install/gbsp.settings.json (read by the game, if a mod or tool added it)

The game never writes this file. It reads it once, at start, and only when `customSettings` is on in `profile/user_settings.json`:

```json
{"autosaveSeconds":30}
```

`autosaveSeconds` is the autosave period P. If custom settings are off, or the file is missing, does not parse or holds no whole number of at least 1 there, P is 120. A change takes effect at the next start.

## install/mods/

A mod is one file named `<name>.mod.json`, with a `name`, a `version`, `quests` of the same shape as `journal.json`'s, whose paths join the journal, and `localization`, a table of text keys to texts per language.

- `lamplighter.mod.json` is always there.
- `broken.mod.json`, only when `Options.BrokenMod` is set, is cut off in the middle of its JSON. A reader must skip it and report it.

## profile/user_settings.json

`language` names the table to use for texts (`Options.Language`, default `en-us`). `customSettings` lets the game honour `install/gbsp.settings.json` (`Options.CustomSettings`, default `false`).

## Faults

Injected by calls on the running game; each is one-shot unless stated.

| Call | Damage |
|---|---|
| `TearNextState` | The next `state.json` is written in place, without a rename, and only its first half. The write after that is whole again. |
| `CrashDuringNextSave` | The next save writes its `metadata.json` whole and the first half of its `save.dat`, then the game dies: no later write of any kind. |
| `Close` | The game stops: its files stay as they are, and nothing is written again. |

## Determinism

For a given `Options.Seed`, `Options.Start`, language, `BrokenMod`, `CustomSettings` and `install/gbsp.settings.json`, every file's contents and modification time are the same on each run, and any step size gives the same files for the same total simulated time. The seed decides the parcels' places, where the ferry and the other player start, the other player's route and the playthrough ids. Without `Options.Start`, times come from the wall clock.
