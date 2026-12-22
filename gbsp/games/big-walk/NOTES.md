# Big Walk: tiers

## Live tier: served

A BepInEx 6 (IL2CPP) mod, `adapter/`, writes the player's position and facing, the puzzles, the radio stations and a tile pyramid of the map into `BepInEx/config/minimap/` about once a second, and the hub serves those files as written. The player must install BepInEx and, under Proton, set a launch option; `gbsp adapter` checks both. `tools/check.sh` checks the whole chain in the game.

The client marks players with a drop it draws itself, since a picture taken from the game may not be committed. The way to show the game's own player marker is for the adapter to write it from the game into its folder, as it writes the map's tiles, for the client to use when it is there; that needs a check in the game.

## Saves tier: served

Built in November 2026, on game version 1.6.0 (Steam build 25723723), Unity 6000.3.

With nothing installed, the hub reads the puzzles, the radio stations and the terrain from the game's own data file, draws the island from the terrain, and joins them with a save, in the same shapes as the adapter's files so that the client draws both tiers with one code path. The map's tiles are served as a document of PNGs in JSON, because core serves one tile pyramid per game and the live tier's state files hold it; core serving a reader's pyramid beside state files' would remove that.

### How the data file is read

- **The bundle**, `Big Walk_Data/data.unity3d`, is gigabytes of LZ4 blocks: read only the blocks needed, never the whole file (`tools/README.md`, "Memory"). Its serialized files have their type trees stripped, so only the engine's own classes have known layouts; a script's fields must be named from the IL2CPP metadata.
- **The metadata**, `Big Walk_Data/il2cpp_data/Metadata/global-metadata.dat`, is version 39, which no open tool read when this was written; its layout was worked out from the file. It names every class's fields in order but not their types, which live in `GameAssembly.dll`, so the reader pins the field lists it relies on and refuses data whose lists differ. After a game update that changes them, work the layouts out again from the interop assemblies (below). An enum's constants can be read from those with `System.Reflection.Metadata` in a few lines of C#, built as a project of its own: the `big-walk` shell's .NET 8 cannot run a lone `.cs` file.
- **The sea level** is not in the data: it is where the live tier's own render draws the coast, and the two match.

**Checked** with `GBSP_BIG_WALK_INSTALL` set (`island/real_test.go`): the same puzzles in the same order, with the same names, places and variant flags, as the adapter's last `puzzles.json` on the owner's PC, and the same stations, names, colours and places as its `stations.json`, which are the live tier's ground truth. The coast was compared by eye with the live tier's zoom 0 tile. On the owner's long save, every puzzle and station key was one the data file gives.

### When the game writes a save

Watched in a throwaway profile holding copies of the saves, with a loop copying a save whenever its time changed. The save is written when its slot is chosen in Host Game and when its world loads. In a save whose player had never walked, it was written mid-play, with no menu open, the moment the player first walked out of the first room, and the one change was the entry saying that player had walked. The game's save manager has no timer or queue among its fields. So I saw the save written at a piece of progress, and I believe every entry, a puzzle solved or a station found among them, is written at once; neither was reached to see it. Walking, standing, menus and ending a session wrote nothing.

The game's own logs have a line for each write. They also hold the player's account name, a partly masked Steam id and each session's join code: never serve or log them.

### What a save holds

The saves are JSON, one `save_<name>_<16 hex>.sav` per save with a `.bak` copy beside it, under `AppData/LocalLow/House House/Big Walk/user_data/save_games/` in the profile folder. A save holds a multiplayer password and, per player who has joined, entries keyed by their platform id (a Steam id for Steam players): never serve, log or test either. Everything about the world is a list of key and number:

- **A solved puzzle** has an entry keyed by the prop name the adapter's `puzzles.json` uses. Its number is where the gourd sits, not which puzzle it is. A gourd is released only when its puzzle is solved, so I believe an unsolved puzzle has no entry; the test save, with none solved, has none. So the save cannot say how many puzzles there are or which are left, and the game's enum of prop names cannot either, since it holds test props and props not on the game's map: the total comes from the data file.
- **A found radio station** has an entry from whose key the adapter's label rule gives the station's name. The enum also holds stations that are not in the world.
- **Other entries** hold the big keys set on their plinths, the lookout lights, gates and doors, the gauntlet's chambers and the world's seed. The rest are keyed by GUIDs, the state of single objects, which cannot be named without the game's scenes.

The play time is not time in the world. The write when a slot is chosen keeps the value loaded; the write when the world loads sets it to the value loaded plus the time since the game was started, menus included.

### What it does not show

- **Where you are.** A save has no position. The live tier gives it.
- **A puzzle whose gourd is released but not yet set in a slot.** I believe it has no entry until it is set, while the adapter counts it as solved, so for that while the saves tier shows the puzzle left. Not seen either way.
- **The game's paper map as a picture.** The bundle holds the painted map as textures on the folding maps, but nothing in the data ties the picture to world positions: the camera that drew it is not in the build, and no grid or label of the map is an object in any scene.

## The game's own coordinates

The game writes a place as two integers, "Z, X", on its GPS device and on puzzle signs. The rule is in the game's compiled code, not its data, so the hub reads it from there for both tiers (`island/coordinates.go`) and refuses code of another shape; the client then shows no coordinates rather than world positions that would look like the game's.

- The signs cannot be used instead. Each keeps in the data the text the game's editor last wrote on it: two of the three match the rule for their targets' world positions, and the third holds numbers written under older constants.
- After a game update that changes the code's shape, work the rule out again by hand as it was first: the interop assemblies (`BepInEx/interop/Assembly-CSharp.dll`, present once BepInEx has run, decompiled with `ilspycmd`) name the classes and the method tokens, and the code is read with capstone at the module's method pointers.
- Not checked in the game. On 2026-11-19 the game was launched twice to look at a folding map and a live position against the GPS device; both runs were stopped for memory (`tools/README.md`) before reaching the folding map, as the first room's passage needs steering by hand. Still open: whether the paper map prints a grid and which way its top points; how the GPS device labels its two numbers; and whether the game's compass points along the turned north, which would put the client's north, the world's +Z, at that turn from the game's.
