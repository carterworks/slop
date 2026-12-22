# Cyberpunk 2077: tiers

## Saves tier: served

The journal (quests, objectives and descriptions, in the game's own order), V's build (attributes, perk trees with descriptions, skills) and a map with the place the save was made. It is read from each save's `sav.dat` and `metadata.9.json`, the game's archives and its TweakDB, and is as old as the newest save. Checked against the game's journal, character and map screens in November 2026.

Known gaps: the experience needed for the next skill level (it comes from a curve in the archives that is not read), highlighted words in perk descriptions (stripped), the player's key bindings in descriptions (shown as the action's name), objectives' progress counters, and the expansion's perk tree's name, which is shown as its stat's record writes it, not as the game's screens name it: the game ties that name to the tree only in its scripts' compiled code, as it does the labels and order of its quest list, which `questlog` therefore writes in.

## Live tier: served

A Lua script, `adapter/init.lua`, that Cyber Engine Tweaks (CET) runs inside the game writes `live.json` about once a second into its own folder, `bin/x64/plugins/cyber_engine_tweaks/mods/gbsp`, the only folder CET lets a mod write to. The hub serves it as written, as `live`: V's position and heading, the tracked quest and objective (in the game's language, for V's voice) with its counter and the places its map pins point to, and the pin the player placed on the game's map. It keeps writing while the game is paused in a menu; at the main menu it writes `{"player":null}`. CET is someone else's mod, a need with a link, and under Proton it needs the launch option `WINEDLLOVERRIDES="winmm,version=n,b" %command%`.

Checked in November 2026 with CET 1.38.1 on patch 2.5 (Steam build 26161058), in a copy of the install with a throwaway profile: walking forward moved V along the heading written; turning right raised it; the objective, quest title and target matched the HUD and the game's map; a pin placed on the map appeared south-east of V in both the game's map and the state.

How it was found, and what to know:

- **A settings file was not tried.** The owner's install had no mod loader; its `-modded` argument only turns on the game's own REDmod loading, whose scripts cannot write a file. With CET giving everything wanted on the next rung, the settings route was not pursued.
- **CET's Lua is sandboxed**: `io.open`, `os.rename` and `os.remove` work only inside the mod's own folder, `load` is missing (`loadstring` and `dofile` are there), and `json` (rxi's json.lua) is a global. `os.rename` onto an existing file fails on Windows and under Wine, so the script removes the old file first; the hub keeps its last good copy in that moment. `json.encode` writes an empty table as `[]` and refuses NaN.
- **The main menu has a player of its own**, standing at the world's origin, which `Game.GetPlayer()` returns as defined: the script asks `Game.GetSystemRequestsHandler():IsPreGame()` first. During a load V appeared straight at the saved place, with no stray position before it.
- **To explore the API**, `DumpType("<class>", false)` lists any class's functions.
- **A probe mod makes the API quick to explore.** A throwaway mod whose `onUpdate` runs `in.lua` from its folder with `loadstring` and writes the result to `out.txt` gives a prompt into the running game from outside: write a file, read the answer a second later. Runtime `Observe` works too; that is how the map pin was placed without a held mouse button (`WorldMapMenuGameController:TrackCustomPositionMappin`).

Not served, and why:

- **The whole journal live.** The journal manager can list every entry with its state, hash and timestamp, enough to build the Quests view from live state through the same `questlog.Build` the saves use. But one walk took tens of milliseconds, a visible hitch if done in one frame; with no coroutines in CET's sandbox it would have to be spread over frames by hand. The Quests view stays as of the last save, and the tracked objective is live.
- **Other map pins.** `GetMappins(gamemappinsMappinTargetType.Map)` gives every pin on the map (vendors, fast travel, gigs), but most have no display name, only a variant enum, and labelling them would mean writing the game's names into the client. Worth doing if the game's map legend can be read from its data.
- **Money, time of day, health, vehicle speed**: readable, but the HUD shows each already, so a second screen adds nothing.

Known gaps: the heading in a vehicle (not driven in the check), what happens during a scene that moves V without the player, and an objective's counter (the objective tracked in the check had none). When a call the script makes fails after a game update, the script logs it to its log in its folder and, for V's position, writes nothing, so the page says when it last saw the game.
