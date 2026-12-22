# Deep Rock Galactic: tiers

## Saves tier: served

The active season challenges with their progress, each class's level and promotions, the season's level and scrip, and credits, perk points and minerals. It is read from the player save, which is Unreal's `GVAS` format and sits under the install folder (`FSD/Saved/SaveGames`), with names read from the game's `.pak` when the hub runs. English only, the game's source language. Checked against the game's character selection and Season Challenges screens in November 2026; the season level was not seen on a game screen.

**Starting the game rewrites the save**, at the title screen, before any input. Run it only from a copy of the install (`tools/README.md`).

How it is read, for whoever changes it: the real-save test decodes every GVAS save and re-encodes it to the same bytes, so a property read wrongly anywhere in a file fails the test, where a reader that skips what it does not know would look right. The names are in the game's `.pak` (`pak`, `uasset`, `gamedata`): assets are found by the shape of their properties rather than by path, and a text that points into a string table is resolved through `/Game/` = `<Project>/Content/`.

Not done: what each upgrade still costs in minerals, which would make the stock a shopping list. The cost rule is in the game's compiled code and would have to be checked screen by screen. Overclocks are not shown either: the owner's save has none forged, so there was nothing to check a reading against.

## Live tier: not built, not tried

What it would add is the mission in progress: objectives, what the team has mined, who is down. None of that is in the save.

### To explore next: the game's own mod support

The owner asked in November 2026 that this be looked into. The game supports mods officially and loads them itself, so an adapter written as one of its mods would need no loader from anyone else. Find out, in this order:

1. What kind of mod the game loads (packed game assets, scripts, both) and how one is installed by hand, so that GBSP could place it under a `gbsp`-named folder.
2. Whether such a mod can write a file. An adapter must (ADR 0002), and mods made only of game assets and visual scripts often cannot. If it can only write through the game's own save or log, see whether a log line the hub can follow would do.
3. Whether the game marks a mod that changes play as "not verified" and keeps such players out of ordinary multiplayer lobbies. An adapter that only reads should not need that mark; if the game cannot tell, say what the player would lose.
4. What the mod can see: the mission's objectives and progress, each player's health and what they carry, what the team has mined.

If a mod of the game's own kind cannot write a file, the remaining route is a generic loader someone else ships and a compiled adapter for it (ADR 0010), with the problems described in Death Stranding's notes.

## Copy protection

From PCGamingWiki and the Steam forums, November 2026: no Denuvo and no anti-cheat. It uses Steam's own DRM and needs Steam running. Check again before trusting this after a big update.
