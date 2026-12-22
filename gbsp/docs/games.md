# Each game

What each game shows is in the [README's table](../README.md#what-each-game-shows).

## Install a game's adapter

Some games need an adapter: files GBSP adds to the game so that its state reaches the hub. GBSP places them only when you ask, on the gaming PC:

```sh
gbsp adapter                    # each game's adapter: what is placed and what is left to do
gbsp adapter install big-walk   # place that game's adapter files
gbsp adapter remove big-walk    # delete them again
```

It only writes files with `gbsp` in their name, and downloads nothing. What it cannot do for you, such as installing a mod loader or setting a launch option, it checks where it can and tells you how to do ([ADR 0005](adr/0005-gbsp-installs-adapter-files-on-request.md)). No page the hub serves can do any of this. `-config` and `-demo` go before the word `adapter`.

## Animal Well

Nothing to install: the hub reads the game's one save file, which holds all three slots. The game writes it only when you save at a telephone, so the map is as of your last telephone, not where you are now. The page opens on the map you have seen, with your stamps and pencil marks, so you can keep your notes in view beside the game and pick out every stamp of one kind at once. Nothing you have not found is placed.

## Big Walk

With nothing installed, the hub reads the game's own data for every puzzle and radio station and where it is, draws a map of the island from it, and joins them with your newest save to say which you have solved and found. The game saves at each piece of progress, so the page is as old as the last thing you did. The first read takes a few seconds and is cached until the game is updated. Places are in the game's own coordinates, as its GPS device and signs write them.

The adapter is a BepInEx plugin that adds your position and the other players', live:

1. Install BepInEx 6 bleeding-edge IL2CPP (x64) into the game folder.
2. On Linux, set the game's launch options to `WINEDLLOVERRIDES="winhttp=n,b" %command%` so that BepInEx loads under Proton or Wine. If they hold another command, such as a performance overlay, put the setting first: after one it does not reach the game. In Steam, they are in the game's Properties.
3. Run `gbsp adapter install big-walk` on the gaming PC.

`gbsp adapter` says what is left to do. It can read the launch options only from Steam, so for a copy it did not find through Steam it says the launch option is not checked.

The first time you enter the world, the adapter renders the whole island into map tiles and reuses them on every launch. From a clone, `nix develop .#big-walk -c games/big-walk/tools/avif-tiles.sh` converts them once to AVIF, which is far smaller; the hub prefers it.

A release, or a hub built with Nix, carries the adapter. A hub built with plain `go build` from a clone has none until you build it: [`games/big-walk/adapter/README.md`](../games/big-walk/adapter/README.md) says how.

## Control

Nothing to install: the hub reads the saves of the GOG copy and the game's own data packs. It shows, for the save Continue Game loads or another you pick, how many of each kind of collectible you have found out of how many there are, and, once you turn them on, the titles of those not found yet, which the game never shows; they stay hidden until then, since some name story events. Names are in English. The Steam copy keeps its saves in Steam's own folder, which GBSP never reads, so for it the page says so; a player with both copies names the GOG one's folders in the config.

## Cyberpunk 2077

With nothing installed, the hub reads the saves and the game's archives: the journal, V's build with every perk tree, and a map of where you saved, for the newest save or another you pick. The first read of the archives takes a while and is cached until the game is updated.

The adapter is a Lua script that Cyber Engine Tweaks, a mod loader other people make, runs inside the game. About once a second it writes where V is, the tracked objective and how far it is, and the pin you placed on the game's map; the page's map then follows V. The script only reads the game. To install it:

1. Install [Cyber Engine Tweaks](https://github.com/maximegmd/CyberEngineTweaks/releases) into the game folder (checked with 1.38.1 on the game's patch 2.5), then start the game once so that it makes its mods folder and asks you to choose a key for its overlay.
2. On Linux, set the game's launch options to `WINEDLLOVERRIDES="winmm,version=n,b" %command%` so that Cyber Engine Tweaks loads under Proton or Wine, with the setting first as for Big Walk.
3. Run `gbsp adapter install cyberpunk-2077` on the gaming PC.

A game update can break Cyber Engine Tweaks until its authors release a new version; the page then says when it last saw the game.

## Deep Rock Galactic

Nothing to install: the hub reads the player save and names what it holds from the game's own packages. It shows the season challenges you are working on, with their progress and rewards; each class's level, promotions and XP; the season's level and scrip; and your credits, perk points and minerals. The game writes its save when it starts and when you return to the Space Rig, so the page is as fresh as your last return. Texts are in English, the game's source language.

## Noita

Noita's page is for the run in progress, which needs the adapter, a mod the game runs itself. With nothing installed the page shows only what you have discovered, from the save folder: every perk and spell, and whether you have found it.

1. Run `gbsp adapter install noita` on the gaming PC.
2. In Noita's main menu, open Mods and turn on GBSP.
3. In the same menu, allow unsafe mods, then close the game once, since it saves that setting only when it closes. The adapter needs Lua's file functions to write its state, and Noita gives those only to unsafe mods. The game warns, rightly, that this gives every installed mod full access to your computer: allow it only if you trust all the mods you have installed.

The adapter writes the run once a second while you play: health, gold, the place, your wands with their spells, flasks, the perks you hold, and, between levels, the perks on offer and what is for sale. It stops while the game is paused, so the page says how long ago it last wrote.
