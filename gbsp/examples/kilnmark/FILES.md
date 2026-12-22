# Kilnmark's files

Kilnmark is a made-up factory game, in which the player digs clay, sand, chalk and ore out of a valley and builds machines that turn them into bricks, glass, wire, mortar and lanterns. This is what it writes, and what a script in its mods folder can do: work from it and the files, as from a real game's, not from the simulator's code. Every name and number in the game is made up.

The game has two folders, chosen by whoever runs it: `install`, its install folder (`Options.Install`), and `profile`, its profile folder (`Options.Profile`). Paths below are relative to the folder named in the heading. Names such as `Options.Install` and `TearNextWrite` are the simulator's own, for running it from Go: see [README.md](README.md).

## Conventions

- Every rate is items per minute, and every power figure is kW.
- Item, machine and milestone ids are lowercase letters, digits and hyphens. A file names things by id only where it says so; names come from `install/data/`.
- Time is simulated time: it starts at `Options.Start` and moves on one second for each second played, so it keeps to the wall clock only while the game is played in real time. A file's modification time is the simulated time of its last write.

## install/data/ (the game's data, written once at start)

### items.json

```json
[{"id":"clay","name":"Clay","kind":"raw"},{"id":"brick","name":"Brick","kind":"part"}, ...]
```

`kind` is `raw` (dug out of the ground), `part` (made, and used by other machines) or `product` (made to be shipped). The order is the game's own, the order its statistics screen lists items in.

### machines.json

```json
[{"id":"kiln","name":"Kiln","power":25,"inputs":{"clay":20},"outputs":{"brick":10}}, ...]
```

- `power` is what one machine draws at full speed; a negative number is what a generator makes at full speed.
- `inputs` and `outputs` are per machine at full speed. Either may be absent: a pit has no inputs, and a water wheel has neither.
- A machine running at a fraction of full speed draws, uses and makes that fraction; a generator short of its inputs makes that fraction of its power.

### milestones.json

```json
[{"id":"guildhall","name":"Bricks for the guildhall","tier":1,"needs":{"brick":300}}, ...]
```

The factory works towards milestones in tiers. A tier is open once every milestone of every lower tier is done; tier 1 is open from the start. A milestone is done once what has been shipped to it reaches each of its `needs`. The game's milestone screen shows the open tiers' milestones and only how many tiers are still locked: what a locked tier asks for is not shown until it opens. Tiers are numbered from 1, with none skipped.

Each second, after the machines run, the game ships from the store to the open tiers' milestones, in data order: to each, as much of each item as it still needs and the store holds.

## profile/saves/

One file per save, `<slot>.kmsave`, written in place, not through a rename:

| File | Written |
|---|---|
| `autosave-1` to `autosave-3` `.kmsave` | every 180 s of play; save n, counting from 1, goes in slot `(n - 1) mod 3 + 1` |
| `manual-1.kmsave` | once, at 60 s, as a player saving before they start building |

A save is gzip-compressed JSON:

```json
{"format":1,"name":"Autosave","factory":"Kilnmark Works","playSeconds":540,"saved":"2031-05-04T09:09:00Z",
 "machines":{"kiln":4,"clay-pit":3},
 "stock":{"clay":120,"brick":0},
 "shipped":{"guildhall":{"brick":120}},
 "stats":[{"made":{"clay":90},"used":{"clay":80}}, ...]}
```

- `format` is 1. A save of another format is not this game's to read.
- `machines` counts each machine placed, by machine id. `stock` is what the factory's store holds, by item id, rounded down to a whole number; an item absent holds none. The store holds at most 500 of each item.
- `shipped` is what has been shipped to each milestone so far, by milestone id and item id, rounded down to a whole number; a milestone nothing has been shipped to is absent.
- `stats` is the game's statistics screen: one entry for each of the last full minutes of play, oldest first, at most 30, with what was made and used in that minute by item id, rounded to 0.1. Shipping to a milestone counts as use. An item absent from `made` or `used` had none of it in that minute.
- `name` is the save's name, as the game's load screen shows it, and `factory` the name the player gave the factory.
- `saved` is RFC 3339, in the player's time zone with its offset; `playSeconds` is seconds played.

## profile/settings.json (written at each start)

`{"mods": false}`: whether the player has allowed mods in the game's settings (`Options.Mods`). The game runs scripts from `install/mods/` only when it is `true`. The setting holds until the game stops: it is chosen when the game starts, and editing the file changes nothing.

## install/mods/ (the game's mod folder)

The game makes this folder when it starts, if it is not there. Each folder in it that holds a `main.script` is a mod, named after its folder. While mods are allowed, the game runs every mod's script once a simulated second, from the first second played, after playing that second and before saving, in the order of their names. It reads each script afresh every time, as it is at that moment, so a mod placed, changed or removed counts from the next second, and a script caught while it is being written is read half-written.

### main.script

UTF-8 text, one command a line. Words are separated by spaces; a blank line, or one whose first word starts with `#`, is skipped. A file is a slash-separated path inside the mod's own folder: an absolute path, one with `..` and, on Windows, a name Windows reserves or one with a `:` are refused, and so is a link that leads out of the mod's folder.

| Command | Does |
|---|---|
| `write <file> <value>...` | Writes one JSON object, with a key for each value named, holding that value as it is now, then a newline. It makes the file's folders as needed and writes the file in place, not through a rename, stamped with the simulated time. |
| `rename <from> <to>` | Renames a file or folder, replacing `<to>` if it exists. Fails if `<from>` does not exist or `<to>`'s folder does not. |

The game checks the whole script before running any of it: a line it does not understand stops the whole script for that second. A command that fails stops the lines after it, and what the lines before it did stands.

### Values a script can read

Each is as of the end of the second just played, by id, with ids as in `install/data/`.

| Value | What it is |
|---|---|
| `playSeconds` | Seconds played, a whole number. |
| `machines` | Each machine placed: `{"kiln":{"count":4,"running":0.75,"limit":"clay"}}`. `count` is how many are placed. `running` is the share of full speed they ran at in the last second, rounded to 0.01; for a generator, the share of its full power. `limit` is what held them back, present only when they ran below full speed: an item id they were short of, `power` when the factory had too little power, or `full` when the store had no room for what they make. When several held them back, it is the one that held them back most. It is present whenever they ran below full speed, even when `running` rounds to 1. |
| `rates` | Each item's count over the last 60 seconds, which is items per minute: `{"clay":{"made":90,"used":80}}`, rounded to 0.1; an item neither made nor used is absent. In the first minute of play it is the count so far, not scaled to a minute. |
| `power` | The last second's power: `{"capacity":480,"demand":435,"draw":402.5}`. `capacity` is what the generators made, `demand` what every machine would draw at full speed, `draw` what they drew. Rounded to 0.1. |
| `stock` | What the store holds, as in a save. |
| `shipped` | What has been shipped to each milestone, as in a save. |
| `stats` | The statistics screen, as a save's `stats`. |

A script cannot read the game's data or what a locked tier asks for: names, recipes and milestones are in `install/data/`, and which tiers are open follows from them and `shipped`.

## profile/mods.log

The game's log of its mods, appended to, one line each time a mod's outcome changes: `<simulated time, RFC 3339 in the player's time zone> <mod>: <outcome>`. The outcome is `running` once a script runs to its end, the problem when it does not (such as `line 2: no value "nonsense"`), and `gone` when a mod's `main.script` is no longer there. Nothing is logged while a mod keeps the same outcome, and nothing when the game stops; each start of the game logs every mod's first outcome afresh.

## Faults

For whoever runs the simulator from Go, to test against damage a real game can do:

| Call | Damage |
|---|---|
| `TearNextWrite` | The next `write` a script makes writes only the first half of its file. |
| `CrashDuringNextSave` | The next save writes only the first half of its file, then the game stops writing anything. |
| `Close` | The game stops; its files stay as they are. |

## Determinism

For a given `Options.Start` and `Options.Mods`, and the same scripts present at the same times, every file's contents and modification time are the same on each run, and any step size gives the same files for the same total simulated time. The simulated player builds the same factory on every run: more machines at set minutes of play.
